import type { AttendanceWriteResult, PersonMonthResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayableService, drainAttendanceOutOfRoster } from '../../../src/operations/attendance/index.js'
import { REFRESH_CONSUMERS, isOutOfRoster, outstandingRefreshPairs } from '../../../src/operations/rostering/index.js'
import { inTransaction, withTransaction } from '../../../src/platform/db/tx.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedPatternDays, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  type AttendanceRecordFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
} from '../../fixtures/p3/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md:62` — «a record on a rest day is `out_of_roster = true`, captured, visible, not
 * accepted until a supervisor accepts it; a roster change flips the flag without a manual
 * refresh.»
 *
 * ## What this file is really guarding
 *
 * TWO CLAUSES, TWO DIFFERENT MECHANISMS, and the row reads as one sentence only because both
 * happen to be true of the same column.
 *
 *   1. THE FLAG AND THE ACCEPTANCE. `0301:289-297`'s AFTER INSERT/UPDATE **statement** trigger
 *      sets `out_of_roster` from `rostering_day()` (`0299`) for every row a statement writes,
 *      so a rest-day record lands `out_of_roster = true` with `out_of_roster_accepted_by` NULL
 *      the moment it is inserted — this half is a live migration and is asserted directly
 *      against it. §5.3.8(1)'s acceptance gate (`record.ts:633-653`,
 *      `PayableOutOfRosterGate`) then withholds the WHOLE day's payable seconds until a
 *      supervisor makes the positive decision `POST /attendance/{id}/accept-out-of-roster`
 *      is for — that half has no implementation anywhere in `api/src` yet (`GridService`,
 *      P3-T11) and is asserted against the FUTURE 200 and payload.
 *   2. THE ROSTER-CHANGE HALF HAS NO TRIGGER AND NEEDS ONE. `0301`'s two triggers above fire
 *      on writes to `attendance_record` itself; a roster change (ops turns a work day into a
 *      rest day, or the reverse) writes `pattern_day` or `pattern_assignment`, which `0301`
 *      never sees. So the cached flag goes stale with nothing to unstale it, and PD-150/R-20
 *      is the ruling that says what does: `drainAttendanceOutOfRoster(tx)`
 *      (`operations/attendance/index.ts:548-550`), a free function on the attendance barrel,
 *      not a service method, because a drain is called with a transaction and nothing else.
 *      It reads the queue through ROSTERING's own surface —
 *      `outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster)` then
 *      `markRefreshConsumed` — rather than reimplementing the anti-join
 *      `refresh-queue-consumers.spec.ts` (landed) already proves. It throws
 *      `owedBy`-shaped today (P3-T11 owes it too — see "Where the red comes from").
 *
 * Clause 2's test seeds a day the roster covers (flag false), changes the roster so the day
 * becomes rest, and asserts the flag is STILL false until the drain runs. That middle step is
 * what makes the case real: without it, the test cannot tell a drain from a trigger, and it
 * would pass against an implementation that has neither.
 *
 * ## Golden numbers, and where they come from
 *
 * `gate.md:62` names no hours at all — unlike `person-day-alerts.spec.ts`'s 8/9/12/13, there
 * is no gate-row number to convert here. `DEVICE_SECONDS` is a locally chosen fixture INPUT,
 * never asserted back against itself — it only feeds `seedAttendanceRecordFixture` so a rule
 * layer has something to round — so CONVENTIONS §5 (numbers a spec asserts were COMPUTED)
 * is not engaged by this file at all. It does NOT try to predict what `grace_policy` would do
 * to it — see the boundary below.
 *
 * ## Binding rulings
 *
 * **PD-137/R-6 (`DECISIONS.md:325`) — `seedRosterCoverFixture` is mandatory, and here it is
 * the SUBJECT rather than a precondition.** Every other file on PD-137's list uses the cover
 * to keep a record IN roster so its payable sum means something; this file needs a day that
 * IS covered and a day that is NOT, and the difference between them is what it measures.
 * `seedAttendanceRecordFixture` RETURNS `outOfRoster` (`attendance-records.ts:123`) so every
 * `it()` below asserts it rather than assumes it.
 *
 * **PD-150/R-20 (`DECISIONS.md:348`; handoff `2026-09-04-p3-t03a-shared-surface.md:1037-1041`)
 * — the QUEUE half is written against the EXISTING refresh-queue surface, not a new one.**
 * The contradiction ledger's own recommended resolution — "strike the clause, no mechanism
 * even in principle" — is the one PD-150 explicitly WITHDRAWS: its grep was scoped to
 * `api/src` and `packages` and missed `api/test` entirely, where
 * `refresh-queue-consumers.spec.ts` already drains this exact consumer. Nothing here is
 * unwritable; this file's job is the ATTENDANCE-SIDE consequence, not the queue mechanics.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `refresh-queue-consumers.spec.ts` (landed) owns the queue's two-consumer behaviour in full
 * — that both consumers see everything a trigger enqueues, that each consumer's mark is its
 * own, that an unregistered consumer name is refused, that a rolled-back mark leaves its pairs
 * outstanding. This file calls `outstandingRefreshPairs`/`markRefreshConsumed` (through
 * `drainAttendanceOutOfRoster`) exactly as that file proves they work, and asserts only the
 * ATTENDANCE-RECORD consequence — that the cached flag moves. `roster-day-grain.spec.ts`
 * (landed) owns the day-grain walk `seedRosterCoverFixture` composes and the fact that
 * `rostering_day()`/`isOutOfRoster()` read `pattern_day` live with no cache; this file reads
 * `isOutOfRoster()` once, as a precondition that the ROSTER itself already changed, never
 * re-deriving the walk. Neither file's numeric or precedence assertions are repeated here.
 * And this file does NOT assert an exact `payable_seconds` after acceptance — `c7`
 * (`gate.md:21`, this wave) owns the rounding rule's own output; what a rest day's
 * `grace_policy` resolution does to a day with no rostered shift to be late against is that
 * file's question, not this one's. This file asserts only the GATE's own field —
 * `out_of_roster_gate.withheld_seconds` — which `record.ts:633-653` documents exactly: zero
 * unless unaccepted, and the WHOLE day when it is not.
 *
 * ## Where the red comes from
 *
 * Clause 1's first half (the flag, the row's existence) is a live migration and is GREEN
 * today — `0301:289-297`'s trigger already ships. Clause 1's second half goes through HTTP
 * (`GET /api/attendance/person-month`, `POST /api/attendance/{id}/accept-out-of-roster`) and
 * 404s in the real envelope today: `AttendanceGridModule` is registered EMPTY
 * (`attendance-grid.module.ts:20`), so no controller exists to reach `GridService`, whose
 * `acceptOutOfRoster` method (`operations/attendance/index.ts:444-448`) is owed by P3-T11b —
 * `createGridService()` (`grid.factories.ts:7-8`) throws `owedBy('GridService', 'P3-T11a')`
 * the instant it is called, which is WHY the controller cannot exist yet, not a second,
 * independent failure. Every `expect` before an HTTP call in `it()` below is real, seeded,
 * and green; every line after asserts the FUTURE 200 and its payload, never a bare
 * `toBe(404)` (the trap that caught three of wave 1's four lanes) — `assertSanity` below
 * only guards that a 403 is not masquerading as the 404 (PD-164: the permission codes already
 * exist) and that a controller that exists but throws (a 500) is not this file's subject
 * (B.4 of the handoff).
 *
 * Clause 2 calls `drainAttendanceOutOfRoster(tx)` directly (no HTTP surface — spec §4 gives
 * it none, same reason `escalateOverdueQueueItems` has none) and it throws the instant it is
 * called: `notImplemented('drainAttendanceOutOfRoster', 'P3-T11c', …)` — moved out of the
 * barrel before sub-wave C (PD-180's shape), now in
 * `grid/out-of-roster-drain.ts:27-29, :39-41` — reads "drainAttendanceOutOfRoster is not
 * implemented yet — P3-T11c owes it (operations/attendance/grid/out-of-roster-drain.ts)".
 *
 * ## The harness
 *
 * `api/test/setup.ts`'s `beforeEach` (PD-147) truncates every business table before EACH
 * test; nothing here is a heavy corpus import (R-21 does not apply) so each `it()` rebuilds
 * its own small world with a plain async helper rather than a shared hook. `legal_entity`
 * survives truncation (PD-148) but nothing here reads `ot_authorization_gate_from` or
 * `sync_staleness_window_days`, so `withAttendanceSettings` is not needed. `createTestApp()`
 * is built once in `beforeAll`; `asStaff()` is called fresh inside each `it()` that needs an
 * agent, never hoisted, because the `user_account` row it seeds is truncated with everything
 * else between tests.
 */

const HOUR = 3_600
const PERIOD = JULY
/** July 2026: the 3rd is a Friday (`roster-day-grain.spec.ts`'s own verified fact). */
const FRIDAY = 5
const REST_DAY_NUM = 3
const REST_DAY = dateOf(PERIOD, REST_DAY_NUM)
const DEVICE_SECONDS = 8 * HOUR

/** `403` cannot masquerade as this file's `404` (PD-164), and a controller that exists but
 *  throws (`500`) is a different failure than the one this file is about (handoff §B.4). */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, 'not a permission failure wearing this outcome\'s clothes (PD-164)').not.toBe(403)
  expect(
    response.status,
    'a controller that exists but throws is not this file\'s subject (handoff §B.4)',
  ).not.toBe(500)
}

async function readOutOfRoster(recordId: string): Promise<boolean | null> {
  const { rows } = await ownerPool().query<{ out_of_roster: boolean }>(
    'SELECT out_of_roster FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return rows[0]?.out_of_roster ?? null
}

/** Ops turns `date` into rest — a write to `pattern_day` (`0200:271-282`), never to
 *  `attendance_record`, which is the whole reason `0301`'s triggers cannot see it. */
async function flipDayToRest(patternId: string, date: string): Promise<void> {
  await seedPatternDays(patternId, [{ date, day_kind: 'rest', seconds: 0, shift_type_id: null }])
}

type RestDayWorld = { personId: string; contractId: string; departmentId: string; record: AttendanceRecordFixture }

/**
 * One contract, one roster resting `FRIDAY`s, one record captured on `REST_DAY` — clause 1's
 * skeleton. `seedRosterCoverFixture` names exactly this in an inline comment in its own body
 * (`p2/index.ts:886-890`, not the function's doc comment at `:733-796` — `:797` is only the
 * signature line): "with a non-empty `restWeekdays`, a record dated on a rest day is still
 * `out_of_roster = true` — by design, since that is the case `out-of-roster.spec.ts` exists
 * for."
 */
async function seedRestDayWorld(): Promise<RestDayWorld> {
  const org = await seedOrgFixture()
  const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedRosterCoverFixture({
    contractIds: [contract.id],
    period: PERIOD,
    restWeekdays: [FRIDAY],
  })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: REST_DAY,
    deviceSeconds: DEVICE_SECONDS,
  })
  return { personId: contract.personId, contractId: contract.id, departmentId: org.openDepartmentId, record }
}

describe('out-of-roster (gate.md:62; PD-137/R-6, PD-150/R-20)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('clause one — captured, visible, flagged, and withheld until a supervisor accepts (spec.md §§2.8, 2.10)', () => {
    it('lands out_of_roster = true and the row is captured — not hidden (0301:289-297; INV-7)', async () => {
      const world = await seedRestDayWorld()

      // The flag: read back off the fixture's own guarantee 3 (attendance-records.ts:234-241)
      // — never accepted, always the trigger's answer.
      expect(world.record.outOfRoster, 'the statement trigger did not flag a rest-day record').toBe(
        true,
      )

      // Captured and visible: the row EXISTS and is readable — an out-of-roster day is
      // flagged, not suppressed (INV-7's "no row = no record" cuts the other way too: a row
      // that exists must stay a row). Not accepted: the third state (record.ts:633-653)
      // needs both acceptance columns absent, never merely a boolean false.
      const { rows } = await ownerPool().query<{
        out_of_roster: boolean
        out_of_roster_accepted_by: string | null
        out_of_roster_accepted_at: string | null
      }>(
        `SELECT out_of_roster, out_of_roster_accepted_by, out_of_roster_accepted_at
           FROM attendance_record WHERE id = $1`,
        [world.record.id],
      )
      expect(rows, 'no row at all for a rest-day record — it must be captured, never dropped').toHaveLength(
        1,
      )
      expect(rows[0]?.out_of_roster).toBe(true)
      expect(rows[0]?.out_of_roster_accepted_by, 'captured and visible, but not yet accepted').toBeNull()
      expect(rows[0]?.out_of_roster_accepted_at).toBeNull()
    })

    it('withholds the day\'s payable seconds until a supervisor accepts, and releases the gate on acceptance — RED until P3-T11 registers the controller', async () => {
      // A rule set to resolve rounding against, so the future accept call has one to read —
      // the same reason person-day-alerts.spec.ts seeds it before calling its own owed
      // service (attendance-records.ts / p3/index.ts:332-336).
      await seedAttendanceRuleLayer()
      const world = await seedRestDayWorld()
      expect(world.record.outOfRoster, 'precondition for the rest of this test').toBe(true)

      const { agent }: { agent: Agent } = await app.asStaff()

      // BEFORE acceptance: the future grid read must show the record — captured, visible,
      // flagged — with the WHOLE day withheld (record.ts:633-653's own words: "withholds the
      // WHOLE day's payable seconds"). `GET /attendance/person-month` is GridService's
      // (`attendance-grid.module.ts:6`), unreachable until P3-T11 registers a controller.
      const before = await agent
        .get('/api/attendance/person-month')
        .query({ person: world.personId, period: PERIOD })
      assertSanity(before, [404, 200])
      expect(before.status, `GET /api/attendance/person-month: got ${before.status} — ${before.text}`).toBe(
        200,
      )
      const beforeBody = before.body as PersonMonthResponse
      expect(beforeBody.rows[0]?.employment_contract_id).toBe(world.contractId)
      const cellBefore = beforeBody.rows[0]?.cells[REST_DAY_NUM - 1]
      expect(cellBefore?.date).toBe(REST_DAY)
      expect(
        cellBefore?.attendance_record_id,
        'the record must be IN the payload — an out-of-roster day is not hidden',
      ).toBe(world.record.id)
      expect(cellBefore?.out_of_roster).toBe(true)
      expect(cellBefore?.out_of_roster_accepted).toBe(false)
      expect(
        cellBefore?.payable_seconds,
        'the whole day withheld while unaccepted, whatever device_seconds says',
      ).toEqual({ seconds: 0 })

      // THE ACCEPTANCE: a positive supervisor decision, §5.3.8(1). `acceptOutOfRosterSchema`
      // (`record.ts:549-552`) takes only `reason_code_id` and `note`, both nullable — the
      // decision IS the payload.
      const accept = await agent
        .post(`/api/attendance/${world.record.id}/accept-out-of-roster`)
        .send({ reason_code_id: null, note: null })
      assertSanity(accept, [404, 200])
      expect(
        accept.status,
        `POST /api/attendance/{id}/accept-out-of-roster: got ${accept.status} — ${accept.text}`,
      ).toBe(200)
      const body = accept.body as AttendanceWriteResult

      // The flag itself never moves on acceptance — there is deliberately no "un-accept"
      // (record.ts:533-548) and the day is still, factually, one no `work` pattern covers.
      expect(body.record.out_of_roster, 'acceptance is a decision ABOUT the flag, not a flip of it').toBe(
        true,
      )
      expect(body.record.out_of_roster_accepted_by, 'the positive decision').not.toBeNull()
      expect(body.record.out_of_roster_accepted_at).not.toBeNull()

      // The gate itself (record.ts:648-653) — nothing withheld once accepted.
      expect(body.payable.out_of_roster_gate.out_of_roster).toBe(true)
      expect(body.payable.out_of_roster_gate.accepted_by).not.toBeNull()
      expect(
        body.payable.out_of_roster_gate.withheld_seconds,
        'released — the gate that zeroed the day now withholds nothing',
      ).toEqual({ seconds: 0 })
      // The boundary: this file does not predict grace_policy's exact output on a rest day
      // (c7's question, not this one's) — only that the gate actually let something through.
      expect(
        body.payable.payable_seconds,
        'released means non-zero, not a specific number — see the header\'s boundary',
      ).not.toEqual({ seconds: 0 })
    })
  })

  describe('clause two — a roster change flips the flag without a manual refresh (PD-150, R-20)', () => {
    /** One contract, one roster with NO rest days (`restWeekdays` defaults to `[]` —
     *  `p2/index.ts:727-728`), one record on a day the roster currently covers. */
    async function seedCoveredWorld(): Promise<{
      contractId: string
      patternId: string
      changedDay: string
      record: AttendanceRecordFixture
    }> {
      const org = await seedOrgFixture()
      const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
      const cover = await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD })
      const changedDay = dateOf(PERIOD, 10)
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: org.openDepartmentId,
        entryDate: changedDay,
        deviceSeconds: DEVICE_SECONDS,
      })
      expect(
        record.outOfRoster,
        'precondition — the day must be a WORK day at INSERT time, or the case cannot tell a ' +
          'drain from a trigger',
      ).toBe(false)
      return { contractId: contract.id, patternId: cover.patternId, changedDay, record }
    }

    async function attendanceConsumerOutstanding(contractId: string): Promise<boolean> {
      const pairs = await inTransaction((tx) =>
        outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster),
      )
      return pairs.some((pair) => pair.employment_contract_id === contractId && pair.period === PERIOD)
    }

    it('the flag stays stale after the roster changes, and only the drain moves it', async () => {
      const world = await seedCoveredWorld()

      await flipDayToRest(world.patternId, world.changedDay)

      // The roster's OWN read is live: `rostering_day()`/`isOutOfRoster()` recompute from
      // `pattern_day` on every call, no cache (`roster-day-grain.spec.ts`, landed) — so it
      // already says rest, with nothing run to make it say so.
      expect(
        await isOutOfRoster(world.contractId, world.changedDay),
        'the roster itself must already see the change — this is a live read, not a cache',
      ).toBe(true)

      // But the CACHED column on the record — set once, by 0301's trigger, at INSERT — has
      // no trigger listening to `pattern_day`. THIS is the line that makes the case real:
      // without it, the test could not tell a drain from a trigger.
      expect(
        await readOutOfRoster(world.record.id),
        'stale, on purpose — nothing has refreshed the record yet',
      ).toBe(false)

      // And the change DID dirty the queue for the attendance consumer —
      // refresh-queue-consumers.spec.ts (landed) owns WHY both consumers see it; this only
      // reads that it is so before trusting the drain below to have something to do.
      expect(
        await attendanceConsumerOutstanding(world.contractId),
        'pattern_day_enqueue_update (0201:280-283) did not dirty the attendance consumer',
      ).toBe(true)

      // WHERE THE RED COMES FROM (see the header): drainAttendanceOutOfRoster throws the
      // instant it is called, before the transaction does anything. Everything above this
      // line is real, seeded, and green today; everything below documents the FUTURE correct
      // behaviour — never a `.rejects.toThrow()` standing in for it.
      await withTransaction((tx) => drainAttendanceOutOfRoster(tx))

      expect(
        await readOutOfRoster(world.record.id),
        'the drain must flip the cached flag to match the roster it just read',
      ).toBe(true)
      expect(
        await attendanceConsumerOutstanding(world.contractId),
        'a successful drain must mark the pair consumed, not leave it outstanding',
      ).toBe(false)
    })

    it('recomputes payable_seconds for every record whose flag it moved — both directions (T-16 showed 0.0 h for a day rostered after import)', async () => {
      // A rule layer, so payable() has a subject to resolve rounding against.
      await seedAttendanceRuleLayer()
      const world = await seedCoveredWorld()
      const readPayable = async (): Promise<number> => {
        const { rows } = await ownerPool().query<{ payable_seconds: number }>(
          'SELECT payable_seconds FROM attendance_record WHERE id = $1',
          [world.record.id],
        )
        return rows[0]?.payable_seconds ?? -1
      }
      // Bring the stored value current for the covered day: the fixture writes 0 unasked.
      await withTransaction(() => createPayableService().payable(world.record.id))
      const coveredPayable = await readPayable()
      expect(coveredPayable, 'precondition — a covered 8 h day pays something').toBeGreaterThan(0)

      const { rows: original } = await ownerPool().query<{ day_kind: 'work'; seconds: number; shift_type_id: string | null }>(
        `SELECT pd.day_kind, pd.seconds, pd.shift_type_id FROM pattern_day pd
          WHERE pd.roster_pattern_id = $1 AND pd.date = $2::date`,
        [world.patternId, world.changedDay],
      )
      expect(original).toHaveLength(1)

      // work → rest: the unaccepted out-of-roster gate must zero the STORED value, not just the flag.
      await flipDayToRest(world.patternId, world.changedDay)
      await withTransaction((tx) => drainAttendanceOutOfRoster(tx))
      expect(await readOutOfRoster(world.record.id)).toBe(true)
      expect(await readPayable(), 'withheld whole once the day left the roster').toBe(0)

      // rest → work: the case the owner hit — the roster arrives after the import, the flag
      // clears, and the payable must come back without anyone touching the record.
      await seedPatternDays(world.patternId, [{
        date: world.changedDay,
        day_kind: original[0]!.day_kind,
        seconds: original[0]!.seconds,
        shift_type_id: original[0]!.shift_type_id,
      }])
      await withTransaction((tx) => drainAttendanceOutOfRoster(tx))
      expect(await readOutOfRoster(world.record.id)).toBe(false)
      expect(await readPayable(), 'released back to the covered value by the drain alone').toBe(coveredPayable)
    })

    it('a rolled-back drain leaves the pair outstanding and the cached flag untouched, for the next attempt', async () => {
      const world = await seedCoveredWorld()
      await flipDayToRest(world.patternId, world.changedDay)
      expect(await attendanceConsumerOutstanding(world.contractId)).toBe(true)

      // The transaction is a parameter for the same reason `refreshRosteringProjection`'s is
      // (`rostering/index.ts:276-283`): a rollback of the write that dirtied the queue must
      // roll back the recompute AND leave the pair outstanding for the next attempt. The
      // rejection is pinned to the DELIBERATE throw's own message, not a bare
      // `.rejects.toThrow()` — the header's "Where the red comes from" section forbids that
      // shape because an untyped matcher would also be satisfied by
      // `drainAttendanceOutOfRoster`'s OWN owedBy throw, proving nothing about a rollback at
      // all. Today that is exactly what happens:
      // the deliberate throw on the next line is never reached, the owedBy throw's message
      // does not match this one, and the pinned matcher fails — red for the sanctioned reason
      // (`operations/attendance/index.ts:548-550, :560-562`), not a fixture error. The day
      // P3-T11 lands, the drain actually runs first, THEN the deliberate throw fires with
      // this exact message and the matcher passes — and a future drain that throws for an
      // unrelated bug (a bad query, a `TransactionRequired`) can no longer wear this test's
      // clothes, because its message will not match either.
      await expect(
        withTransaction(async (tx) => {
          await drainAttendanceOutOfRoster(tx)
          throw new Error('the write that dirtied the roster failed after the drain ran')
        }),
      ).rejects.toThrow('the write that dirtied the roster failed after the drain ran')

      // The queue-side half of this (a rolled-back mark leaves ITS pair outstanding) is
      // `refresh-queue-consumers.spec.ts:139-152`'s general proof, but for
      // `REFRESH_CONSUMERS.rosteringProjection`; kept here too, for
      // `REFRESH_CONSUMERS.attendanceOutOfRoster`, because that file never exercises this
      // consumer's rollback and this is the only place it is — cheap to keep given the
      // transaction above already exists for the flag assertion that follows.
      expect(
        await attendanceConsumerOutstanding(world.contractId),
        'a rolled-back drain must leave its pair outstanding for the next attempt',
      ).toBe(true)
      // This one IS this file's own: the cached flag on the record, not the queue pair.
      expect(
        await readOutOfRoster(world.record.id),
        'a rolled-back drain must not have moved the cached flag either',
      ).toBe(false)
    })
  })
})
