import { suggestQuerySchema, type SecondsObject, type SuggestResponse, type SuggestedFillRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drainAttendanceOutOfRoster } from '../../../src/operations/attendance/index.js'
import {
  REFRESH_CONSUMERS,
  isOutOfRoster,
  markRefreshConsumed,
  outstandingRefreshPairs,
} from '../../../src/operations/rostering/index.js'
import { inTransaction, withTransaction } from '../../../src/platform/db/tx.js'
import { seedContractFixture, seedOrgFixture, type ContractFixture } from '../../fixtures/p1/index.js'
import {
  JULY,
  dateOf,
  seedFlipEventFixture,
  seedPatternDays,
  seedRosterCoverFixture,
  seedTransitionDayOverrideFixture,
} from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-FAL-C3b-09, -10 and -11 — three of the twelve falsifiers the C3b review proved nothing
 * in the tree makes (`tasks.md` row P3-FAL-C3b; STATUS.md's sub-wave C record).
 * Orchestrator-owned under PD-191.
 *
 * ## 09 — `source` and `pattern_code` report the walk that actually answered (§2.10)
 *
 * `grid.ts:650-657`: `source` is «override | segment | none» and `pattern_code` the pattern
 * that answered. `suggested-fill-12h.spec.ts` (landed) asserts neither field; today `source`
 * could be hard-coded `'none'` and `pattern_code` `null` and every landed spec stays green.
 * Its three-contract scenario is copied here (spec-locally — that file is not edited) and a
 * FOURTH contract carries a `transition_day_override` on the suggest date, so both directions
 * of `rosterDays()`'s override-first precedence (PD-118; `roster-day.ts`) are pinned at the
 * endpoint: the overridden contract answers `'override'` with the override's own hours, the
 * 12 h contract answers `'segment'` with its seeded pattern's code.
 *
 * ## 10 — the fill reports a cell that already holds a record (`grid.ts:648-649`)
 *
 * «Never used to withhold a row; only to report `record_id` on it.» Both landed assertions
 * of `record_id` assert `null`, so `loadRecordIds` (`suggest.service.ts:59-82`) could
 * `return new Map()` on line one and stay green. One seeded record on the suggest date →
 * that contract's `record_id` IS the seeded id, the other two stay `null`, and its
 * `suggested_seconds` is STILL populated.
 *
 * ## 11 — the drain narrows to the outstanding pairs, and its count is real (PD-273)
 *
 * `out-of-roster-drain.ts` reads the outstanding (contract, period) pairs and fires a benign
 * UPDATE over exactly their records. `out-of-roster.spec.ts` seeds ONE contract, so a
 * WHERE-less full-table sweep passes its clause 2 unchanged, and its rollback case is
 * satisfied by `return 0` on line one. Two contracts in one department and period, each with
 * an in-roster record; only A's roster day flips to rest; the drain must move A's flag, leave
 * B's row BYTE-IDENTICAL (`updated_at` included — the assertion the benign UPDATE can fail),
 * and return exactly 1. The same non-zero count is asserted INSIDE the doomed transaction of
 * the rollback case, before the deliberate throw.
 *
 * ## Golden numbers (CONVENTIONS §5)
 *
 * Every second is `N * HOUR` for an `N` this file chose as a fixture INPUT (8, 12, the
 * override's 10). `pattern_code` is read off the seeded `roster_pattern` row by the id the
 * fixture returned — a fixture fact, never the endpoint's answer fed back to itself.
 *
 * PD-147: `setup.ts` truncates before EACH test; every `it()` builds its own world.
 */

const HOUR = 3_600
const OVERRIDE_HOURS = 10
const SUGGEST_DATE = dateOf(JULY, 15)

function departmentOf(contract: ContractFixture): string {
  if (contract.departmentId === null) {
    throw new Error('fal-c3b-suggest-drain fixture: seedContractFixture returned a NULL departmentId')
  }
  return contract.departmentId
}

async function patternCodeOf(patternId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ code: string }>('SELECT code FROM roster_pattern WHERE id = $1', [patternId])
  const code = rows[0]?.code
  if (!code) throw new Error(`no roster_pattern ${patternId}`)
  return code
}

type SuggestWorld = {
  departmentId: string
  siteId: string
  twelveHour: ContractFixture
  eightHour: ContractFixture
  restDay: ContractFixture
  twelveHourPatternId: string
}

/** `suggested-fill-12h.spec.ts:135-160`'s scenario, copied: a 12 h, an 8 h and a rest-day
 *  contract in one department; `SUGGEST_DATE` is a Wednesday (isoWeekday 3). */
async function seedSuggestWorld(): Promise<SuggestWorld> {
  const twelveHour = await seedContractFixture({ n: 1 })
  const departmentId = departmentOf(twelveHour)
  const { siteId } = twelveHour
  const eightHour = await seedContractFixture({ n: 2, siteId, departmentId })
  const restDay = await seedContractFixture({ n: 3, siteId, departmentId })
  const twelveCover = await seedRosterCoverFixture({ contractIds: [twelveHour.id], period: JULY, hours: 12 })
  await seedRosterCoverFixture({ contractIds: [eightHour.id], period: JULY, hours: 8 })
  await seedRosterCoverFixture({ contractIds: [restDay.id], period: JULY, hours: 8, restWeekdays: [3] })
  return { departmentId, siteId, twelveHour, eightHour, restDay, twelveHourPatternId: twelveCover.patternId }
}

async function callSuggest(agent: Agent, departmentId: string): Promise<Map<string, SuggestedFillRow>> {
  const query = suggestQuerySchema.parse({ department: departmentId, date: SUGGEST_DATE })
  const response = await agent.post('/api/attendance/suggest').query(query)
  expect(response.status, response.text).toBe(200)
  const body = response.body as SuggestResponse
  return new Map(body.rows.map((row) => [row.employment_contract_id, row]))
}

describe('fal-c3b-suggest-drain.spec.ts — P3-FAL-C3b-09/-10 (§2.10, grid.ts:648-657) and -11 (PD-273)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('POST /api/attendance/suggest', () => {
    it("09 — a transition_day_override answers source 'override' with the override's hours; the 12 h segment answers 'segment' with its pattern's code", async () => {
      const world = await seedSuggestWorld()
      // The fourth contract: an 8 h cover the override then wins over on SUGGEST_DATE.
      const overridden = await seedContractFixture({ n: 4, siteId: world.siteId, departmentId: world.departmentId })
      // Its own 12 h cover would collide with the 12 h pattern's identity for this site and
      // month (`roster_pattern_identity_live`); 8 h shares the eight-hour pattern instead,
      // which is fine — the override, not the segment, is what this contract's row is about.
      const overriddenCover = await seedRosterCoverFixture({ contractIds: [overridden.id], period: JULY, hours: 8 })
      const flip = await seedFlipEventFixture({
        effectiveFrom: SUGGEST_DATE,
        scopeKind: 'contract',
        scopeRef: overridden.id,
        newPatternId: overriddenCover.patternId,
        affectedContractIds: [overridden.id],
      })
      await seedTransitionDayOverrideFixture({
        employmentContractId: overridden.id,
        date: SUGGEST_DATE,
        seconds: OVERRIDE_HOURS * HOUR,
        dayKind: 'work',
        outgoingSeconds: 4 * HOUR,
        incomingSeconds: 6 * HOUR,
        incomingPatternId: overriddenCover.patternId,
        flipEventId: flip.id,
      })
      const twelveHourPatternCode = await patternCodeOf(world.twelveHourPatternId)

      const agent: Agent = (await app.asStaff()).agent
      const rows = await callSuggest(agent, world.departmentId)
      expect(rows.size, 'four contracts, four rows').toBe(4)

      const overriddenRow = rows.get(overridden.id)
      expect(overriddenRow, 'no row for the overridden contract').toBeDefined()
      expect(overriddenRow?.source, 'the override answered, and the endpoint says so').toBe('override')
      expect(overriddenRow?.suggested_seconds, "the override's own hours, not the segment's 8").toEqual<SecondsObject>({
        seconds: OVERRIDE_HOURS * HOUR,
      })

      const twelve = rows.get(world.twelveHour.id)
      expect(twelve?.source, 'the covering segment answered').toBe('segment')
      expect(twelve?.pattern_code, "the seeded pattern's own code, read off roster_pattern").toBe(twelveHourPatternCode)
      expect(twelve?.suggested_seconds).toEqual<SecondsObject>({ seconds: 12 * HOUR })
    })

    it('10 — a contract that already holds a record on the date reports its record_id, the others null, and its suggestion is still populated (grid.ts:648-649)', async () => {
      const world = await seedSuggestWorld()
      const existing = await seedAttendanceRecordFixture({
        employmentContractId: world.eightHour.id,
        departmentId: world.departmentId,
        entryDate: SUGGEST_DATE,
        deviceSeconds: 8 * HOUR,
      })
      expect(existing.outOfRoster, 'precondition: the seeded record is IN roster').toBe(false)

      const agent: Agent = (await app.asStaff()).agent
      const rows = await callSuggest(agent, world.departmentId)

      const eight = rows.get(world.eightHour.id)
      expect(eight?.record_id, 'the FIRST positive assertion of record_id anywhere').toBe(existing.id)
      expect(eight?.suggested_seconds, 'never withheld — only reported').toEqual<SecondsObject>({ seconds: 8 * HOUR })
      expect(rows.get(world.twelveHour.id)?.record_id).toBeNull()
      expect(rows.get(world.restDay.id)?.record_id).toBeNull()
    })
  })

  describe('drainAttendanceOutOfRoster(tx) — PD-273', () => {
    const PERIOD = JULY
    const CHANGED_DAY = dateOf(PERIOD, 10)

    type TwoContractWorld = {
      contractA: string
      contractB: string
      patternA: string
      recordA: string
      recordB: string
    }

    /** Two contracts, one department, one period, DIFFERENT patterns (a shared pattern
     *  would flip both when A's day is edited), each with an in-roster record on
     *  CHANGED_DAY. */
    async function seedTwoContractWorld(): Promise<TwoContractWorld> {
      const org = await seedOrgFixture()
      const a = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId: org.openDepartmentId })
      const b = await seedContractFixture({ n: 2, siteId: org.siteId, departmentId: org.openDepartmentId })
      const coverA = await seedRosterCoverFixture({ contractIds: [a.id], period: PERIOD, hours: 8 })
      const coverB = await seedRosterCoverFixture({ contractIds: [b.id], period: PERIOD, hours: 12 })
      expect(coverA.patternId, 'precondition: A and B are on different patterns').not.toBe(coverB.patternId)
      const recordA = await seedAttendanceRecordFixture({
        employmentContractId: a.id,
        departmentId: org.openDepartmentId,
        entryDate: CHANGED_DAY,
        deviceSeconds: 8 * HOUR,
      })
      const recordB = await seedAttendanceRecordFixture({
        employmentContractId: b.id,
        departmentId: org.openDepartmentId,
        entryDate: CHANGED_DAY,
        deviceSeconds: 8 * HOUR,
      })
      expect(recordA.outOfRoster, 'precondition: A is a WORK day at insert').toBe(false)
      expect(recordB.outOfRoster, 'precondition: B is a WORK day at insert').toBe(false)
      // Seeding the covers ENQUEUES both pairs (0201's assignment/pattern_day triggers), so
      // both would be outstanding before any roster change. B's seed-time pair is marked
      // consumed for THIS consumer through rostering's own surface — the fixture creates the
      // SUBJECT («only A's pair is outstanding»), never the outcome (A's flag, B's row image,
      // the count are all the drain's). The pair is READ off `outstandingRefreshPairs`, never
      // hand-built, so the mark carries the generation the queue row actually holds (PD-281:
      // the first cut of this file wrote a literal without one — and its comment asserted the
      // pre-0309 «once consumed, never outstanding again», which PD-281 found was the defect).
      await inTransaction(async (tx) => {
        const outstanding = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster)
        const bPair = outstanding.filter((pair) => pair.employment_contract_id === b.id && pair.period === PERIOD)
        expect(bPair, 'premise: B\'s seed-time pair is outstanding before it is marked').toHaveLength(1)
        await markRefreshConsumed(tx, REFRESH_CONSUMERS.attendanceOutOfRoster, bPair)
      })
      return { contractA: a.id, contractB: b.id, patternA: coverA.patternId, recordA: recordA.id, recordB: recordB.id }
    }

    async function rowImage(recordId: string): Promise<string> {
      const { rows } = await ownerPool().query<{ image: string }>(
        'SELECT to_jsonb(ar)::text AS image FROM attendance_record ar WHERE id = $1',
        [recordId],
      )
      const image = rows[0]?.image
      if (!image) throw new Error(`no attendance_record ${recordId}`)
      return image
    }

    async function readOutOfRoster(recordId: string): Promise<boolean | null> {
      const { rows } = await ownerPool().query<{ out_of_roster: boolean }>(
        'SELECT out_of_roster FROM attendance_record WHERE id = $1',
        [recordId],
      )
      return rows[0]?.out_of_roster ?? null
    }

    async function outstandingContracts(): Promise<string[]> {
      const pairs = await inTransaction((tx) => outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster))
      return pairs.filter((pair) => pair.period === PERIOD).map((pair) => pair.employment_contract_id)
    }

    it("11 — only A's pair is outstanding; the drain flips A, leaves B byte-identical (updated_at included), and returns exactly 1", async () => {
      const world = await seedTwoContractWorld()
      // Ops turns A's day into rest — a `pattern_day` write, invisible to 0301's triggers.
      await seedPatternDays(world.patternA, [{ date: CHANGED_DAY, day_kind: 'rest', seconds: 0, shift_type_id: null }])
      expect(await isOutOfRoster(world.contractA, CHANGED_DAY)).toBe(true)
      expect(await isOutOfRoster(world.contractB, CHANGED_DAY)).toBe(false)

      // BEFORE the drain: exactly A's pair is outstanding, and both cached flags are stale-false.
      const outstanding = await outstandingContracts()
      expect(outstanding, "only A's roster changed").toContain(world.contractA)
      expect(outstanding).not.toContain(world.contractB)
      expect(await readOutOfRoster(world.recordA)).toBe(false)
      const imageBBefore = await rowImage(world.recordB)

      const moved = await withTransaction((tx) => drainAttendanceOutOfRoster(tx))

      expect(moved, 'the return value is the number of records the drain MOVED — one').toBe(1)
      expect(await readOutOfRoster(world.recordA), "A's cached flag now matches the roster").toBe(true)
      expect(
        await rowImage(world.recordB),
        "B's row is byte-identical to its before-image — the benign UPDATE must not have touched it",
      ).toBe(imageBBefore)
      expect(await outstandingContracts()).not.toContain(world.contractA)
    })

    it('11b — inside a doomed transaction the drain still reports 1 before the deliberate throw, and the rollback leaves A unmoved and outstanding', async () => {
      const world = await seedTwoContractWorld()
      await seedPatternDays(world.patternA, [{ date: CHANGED_DAY, day_kind: 'rest', seconds: 0, shift_type_id: null }])
      expect(await outstandingContracts()).toContain(world.contractA)
      const imageBBefore = await rowImage(world.recordB)

      let countInsideDoomedTx: number | null = null
      await expect(
        withTransaction(async (tx) => {
          countInsideDoomedTx = await drainAttendanceOutOfRoster(tx)
          throw new Error('the write that dirtied the roster failed after the drain ran')
        }),
      ).rejects.toThrow('the write that dirtied the roster failed after the drain ran')

      // The count is asserted INSIDE the doomed transaction — a `return 0` on line one passes
      // the landed rollback case and fails here.
      expect(countInsideDoomedTx, 'the drain moved one record before the rollback').toBe(1)
      expect(await readOutOfRoster(world.recordA), 'rolled back — the cached flag did not move').toBe(false)
      expect(await rowImage(world.recordB)).toBe(imageBBefore)
      expect(await outstandingContracts(), 'rolled back — the pair is still outstanding').toContain(world.contractA)
    })
  })
})
