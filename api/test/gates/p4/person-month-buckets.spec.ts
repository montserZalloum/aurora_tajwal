import type { PersonMonthResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §3 item 5 (P4-FIX-17):
 *
 *   > T-4 for عتويل (seeded with two contracts): two contract rows with 0 overtime each and a
 *   > person-day line with 8 h statutory overtime per day and "day-sum check only" for Cementra.
 *
 * and `spec.md` §5's T-4 bullet («per-contract bucket columns from the summary filtered by
 * contract») as ruled by **PD-352**: the person-month READ fills the five Phase-4 buckets
 * SERVER-SIDE from `day_classification`, in one aggregate grouped by `employment_contract_id`,
 * scoped by legal entity like every other read in `person-month.service.ts`. The person totals
 * are the server's sum over the person's contracts. Nothing is computed by the client and
 * nothing is read from `/classification/summary` per strip.
 *
 * ## Why this is a person-month spec, not a summary spec
 *
 * The response the screen already reads (`record.ts`'s `PersonMonthTotals`) documents these
 * five fields as «Phase 4's» and `null` until it lands (`record.ts:~861-865`, `grid.ts:~291-300`);
 * the service hard-coded `basic: null, ot_authorised: null, ot_unauthorised: null, rest: null,
 * holiday: null` on both the strip totals and the person totals. This file pins the wiring that
 * fills them, from the source of truth (`day_classification`), THROUGH the HTTP route the screen
 * calls (`GET /api/attendance/person-month`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Before the fix the response's five fields are `null`, so the
 *   two cases that read a value fail on `'strip basic is null — person-month does not read
 *   day_classification'`/the person-total twin, not on a missing module.
 * - **Reaches the writer.** The runner (`createClassificationRunner().run(…)`) writes the
 *   `day_classification` rows; the fixtures seed only the contracts, the roster cover and the
 *   attendance records.
 * - **Golden not from the SUT.** The expected seconds are read back from `day_classification`
 *   directly and, first, pinned to the shipped layer's own arithmetic — a 10 h day over an 8 h
 *   roster gives basic 8 h + 2 h unauthorised overtime (`spec.md` §2.2/§2.4) — never read from
 *   the person-month response.
 * - **Negative control is reachable.** The third contract carries a record but the runner is
 *   scoped to the OTHER department, so it has no classified day: its strip must keep `null`
 *   (never `0` — PRD-INV-7/INV-9), while its `payable` is still its own number. A period with
 *   no run at all pins the all-null case.
 * - **Pins sourced.** `gate.md` §3 item 5, `spec.md` §5 (T-4), PD-352, INV-7, INV-9.
 * - **Tenancy.** The route is driven as a staff session (`asStaff()`); every read in the
 *   service carries the mandatory legal-entity predicate (CONVENTIONS §4).
 */

const HOUR = 3_600
const PERIOD = '2026-05'
const DATE = '2026-05-14'
/** A 10 h day over the 8 h roster: basic 8 h, overtime 2 h (`spec.md` §2.2). */
const CLASSIFIED_SECONDS = 10 * HOUR
const BASIC_SECONDS = 8 * HOUR
const UNAUTHORISED_SECONDS = 2 * HOUR
/** The third contract's unclassified record: still a real number on its strip. */
const UNCLASSIFIED_SECONDS = 4 * HOUR

const CTX: WriteContext = {
  actorId: 'p4-fix-17',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-fix-17-person-month-buckets',
}

type World = {
  legalEntityId: string
  personId: string
  contractA: string
  contractB: string
  contractC: string
  departmentId: string
  closedDepartmentId: string
}

/**
 * Three contracts of ONE person. A and B sit in the open department and are classified by a
 * real runner run over the period; C sits in the other department so the run leaves it
 * unclassified. Every contract carries a record, so C's strip is a strip with a payable and a
 * blank classification, not an empty strip.
 */
async function seedWorld(run: boolean): Promise<World> {
  const org = await seedOrgFixture()
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1, nameAr: 'عتويل اختبار P4-FIX-17' })

  const contractA = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })
  const contractC = await seedContractFixture({
    n: 3,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.closedDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({
    contractIds: [contractA.id, contractB.id, contractC.id],
    period: PERIOD,
    hours: 8,
  })
  await markRosterCoverageCurrent([contractA.id, contractB.id, contractC.id])

  await seedAttendanceRecordFixture({
    employmentContractId: contractA.id,
    departmentId: org.openDepartmentId,
    entryDate: DATE,
    payableSeconds: CLASSIFIED_SECONDS,
    deviceSeconds: CLASSIFIED_SECONDS,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: contractB.id,
    departmentId: org.openDepartmentId,
    entryDate: DATE,
    payableSeconds: CLASSIFIED_SECONDS,
    deviceSeconds: CLASSIFIED_SECONDS,
  })
  // C's record is real and payable; only its CLASSIFICATION is absent.
  await seedAttendanceRecordFixture({
    employmentContractId: contractC.id,
    departmentId: org.closedDepartmentId,
    entryDate: DATE,
    payableSeconds: UNCLASSIFIED_SECONDS,
    deviceSeconds: UNCLASSIFIED_SECONDS,
  })

  if (run) {
    await createClassificationRunner().run(
      { scope: 'department', ref: org.openDepartmentId, period: PERIOD },
      CTX,
    )
  }

  return {
    legalEntityId: org.legalEntityId,
    personId: person.id,
    contractA: contractA.id,
    contractB: contractB.id,
    contractC: contractC.id,
    departmentId: org.openDepartmentId,
    closedDepartmentId: org.closedDepartmentId,
  }
}

/** PD-542: seed one queue lifecycle state directly to pin the coverage precedence. */
async function insertClassificationRequest(input: {
  world: World
  scopeKind: 'department' | 'contract'
  scopeRef: string
  status: 'pending' | 'running' | 'complete' | 'failed'
  errorCode?: string | null
}): Promise<string> {
  const id = `CRQ-P4-FIX17-${ulid()}`
  const started = input.status === 'running' || input.status === 'complete' || input.status === 'failed'
  const finished = input.status === 'complete' || input.status === 'failed'
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
        requested_at, started_at, finished_at, last_error_code)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual', now(),
             CASE WHEN $7::boolean THEN now() ELSE NULL END,
             CASE WHEN $8::boolean THEN now() ELSE NULL END, $9)`,
    [id, input.world.legalEntityId, input.scopeKind, input.scopeRef, PERIOD, input.status, started, finished, input.errorCode ?? null],
  )
  return id
}

/** PD-542: fixture assignments are direct, so record the current classification generation. */
async function markRosterCoverageCurrent(contractIds: readonly string[]): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rostering_refresh_consumption
       (employment_contract_id, period, consumer, consumed_generation)
     SELECT q.employment_contract_id, q.period, 'classification', q.generation
       FROM rostering_projection_refresh_queue q
      WHERE q.employment_contract_id = ANY($1::text[])
        AND q.period = $2
     ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
       SET consumed_generation = GREATEST(
             rostering_refresh_consumption.consumed_generation,
             EXCLUDED.consumed_generation
           )`,
    [contractIds, PERIOD],
  )
}

type DbBuckets = {
  basic: number
  ot_authorised: number
  ot_unauthorised: number
  rest: number
  holiday: number
}

/** The source of truth, read directly — never the response. */
async function dbBucketsByContract(personId: string): Promise<Map<string, DbBuckets>> {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    basic: number
    ot_authorised: number
    ot_unauthorised: number
    rest: number
    holiday: number
  }>(
    `SELECT employment_contract_id,
            SUM(basic_seconds)::int AS basic,
            SUM(authorised_overtime_seconds)::int AS ot_authorised,
            SUM(unauthorised_overtime_seconds)::int AS ot_unauthorised,
            SUM(rest_day_seconds)::int AS rest,
            SUM(holiday_seconds)::int AS holiday
       FROM day_classification
      WHERE person_id = $1
      GROUP BY employment_contract_id`,
    [personId],
  )
  return new Map(
    rows.map((row) => [
      row.employment_contract_id,
      {
        basic: row.basic,
        ot_authorised: row.ot_authorised,
        ot_unauthorised: row.ot_unauthorised,
        rest: row.rest,
        holiday: row.holiday,
      },
    ]),
  )
}

function stripOf(body: PersonMonthResponse, contractId: string) {
  const strip = body.rows.find((row) => row.employment_contract_id === contractId)
  if (!strip) throw new Error(`person-month did not return a strip for contract ${contractId}`)
  return strip
}

const FIVE = ['basic', 'ot_authorised', 'ot_unauthorised', 'rest', 'holiday'] as const

describe('person-month-buckets · T-4 per-contract buckets from day_classification (PD-352)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  async function fetchMonth(personId: string, period: string): Promise<PersonMonthResponse> {
    const { agent }: { agent: Agent } = await app.asStaff()
    const response = await agent
      .get('/api/attendance/person-month')
      .query({ person: personId, period })
    expect(response.status, `GET /api/attendance/person-month: got ${response.status} — ${response.text}`).toBe(
      200,
    )
    return response.body as PersonMonthResponse
  }

  it('(a) each classified strip equals its contract’s day_classification sums, exact seconds', async () => {
    const world = await seedWorld(true)
    const db = await dbBucketsByContract(world.personId)

    // The shipped layer's own arithmetic, pinned first: 10 h over an 8 h roster is
    // basic 8 h + 2 h overtime, and with no authorisation cover the 2 h are unauthorised.
    const expectedA = db.get(world.contractA)
    expect(expectedA, 'the runner wrote no day_classification for contract A').toBeDefined()
    expect(expectedA?.basic, 'shipped layer: MIN(10h, 8h) = 8h basic').toBe(BASIC_SECONDS)
    expect(expectedA?.ot_unauthorised, 'shipped layer: MAX(10h − 8h, 0) = 2h unauthorised').toBe(
      UNAUTHORISED_SECONDS,
    )
    expect(expectedA?.ot_authorised).toBe(0)
    expect(expectedA?.rest).toBe(0)
    expect(expectedA?.holiday).toBe(0)
    const expectedB = db.get(world.contractB)
    expect(expectedB, 'the runner wrote no day_classification for contract B').toBeDefined()

    const body = await fetchMonth(world.personId, PERIOD)
    for (const contractId of [world.contractA, world.contractB]) {
      const strip = stripOf(body, contractId)
      const expected = db.get(contractId)!
      expect(
        strip.totals.basic,
        'strip basic is null — person-month does not read day_classification',
      ).toEqual({ seconds: expected.basic })
      expect(
        strip.totals.ot_authorised,
        'strip ot_authorised is null — person-month does not read day_classification',
      ).toEqual({ seconds: expected.ot_authorised })
      expect(
        strip.totals.ot_unauthorised,
        'strip ot_unauthorised is null — person-month does not read day_classification',
      ).toEqual({ seconds: expected.ot_unauthorised })
      expect(
        strip.totals.rest,
        'strip rest is null — person-month does not read day_classification',
      ).toEqual({ seconds: expected.rest })
      expect(
        strip.totals.holiday,
        'strip holiday is null — person-month does not read day_classification',
      ).toEqual({ seconds: expected.holiday })
    }
    // The gate's own words: «two contract rows with 0 overtime each». A classified zero is a
    // fact and must be stated as `0`, never as the «not computed yet» null of case (b).
    expect(stripOf(body, world.contractA).totals.ot_authorised, 'a classified 0 OT is stated, not omitted').toEqual(
      { seconds: 0 },
    )
  })

  it('(b) the unclassified strip keeps all five fields null and still states its payable', async () => {
    const world = await seedWorld(true)
    const db = await dbBucketsByContract(world.personId)
    expect(db.get(world.contractC), 'the run reached a contract it was not scoped to').toBeUndefined()

    const body = await fetchMonth(world.personId, PERIOD)
    const stripC = stripOf(body, world.contractC)
    for (const field of FIVE) {
      expect(
        stripC.totals[field],
        `an unclassified strip must keep ${field} null — «not computed yet» is not «zero» (INV-7/INV-9)`,
      ).toBeNull()
    }
    // The payable is the record's own number, untouched by the missing classification.
    expect(stripC.totals.payable.seconds, 'the unclassified strip still carries its payable').toBe(
      UNCLASSIFIED_SECONDS,
    )
  })

  it('(c) the person totals are the server’s sum over the classified contracts', async () => {
    const world = await seedWorld(true)
    const db = await dbBucketsByContract(world.personId)
    const a = db.get(world.contractA)!
    const b = db.get(world.contractB)!

    const body = await fetchMonth(world.personId, PERIOD)
    expect(body.totals.basic, 'person totals basic is null — the server does not sum the contracts').toEqual({
      seconds: a.basic + b.basic,
    })
    expect(
      body.totals.ot_authorised,
      'person totals ot_authorised is null — the server does not sum the contracts',
    ).toEqual({ seconds: a.ot_authorised + b.ot_authorised })
    expect(
      body.totals.ot_unauthorised,
      'person totals ot_unauthorised is null — the server does not sum the contracts',
    ).toEqual({ seconds: a.ot_unauthorised + b.ot_unauthorised })
    expect(body.totals.rest, 'person totals rest is null — the server does not sum the contracts').toEqual({
      seconds: a.rest + b.rest,
    })
    expect(
      body.totals.holiday,
      'person totals holiday is null — the server does not sum the contracts',
    ).toEqual({ seconds: a.holiday + b.holiday })
  })

  it('(d) a period with no classification at all leaves every field null, strip and person alike', async () => {
    const world = await seedWorld(false)
    const db = await dbBucketsByContract(world.personId)
    expect(db.size, 'no run was made, so no contract has a classified day').toBe(0)

    const body = await fetchMonth(world.personId, PERIOD)
    for (const strip of body.rows) {
      for (const field of FIVE) {
        expect(
          strip.totals[field],
          `no classification exists, so a strip must not invent a number for ${field}`,
        ).toBeNull()
      }
    }
    for (const field of FIVE) {
      expect(body.totals[field], `no classification exists, so the person total ${field} stays null`).toBeNull()
    }
    expect(body.classification_coverage).toMatchObject({
      status: 'none', records: 3, classified: 0, missing: 3, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    })
    expect(stripOf(body, world.contractA).classification_coverage.status).toBe('none')
  })

  it('moves none → partial → complete as department requests drain, retaining ISO last_run_at', async () => {
    const world = await seedWorld(false)
    const before = await fetchMonth(world.personId, PERIOD)
    expect(before.classification_coverage.status).toBe('none')

    await insertClassificationRequest({
      world,
      scopeKind: 'department',
      scopeRef: world.departmentId,
      status: 'pending',
    })
    await drainClassificationRequests()

    const partial = await fetchMonth(world.personId, PERIOD)
    expect(partial.classification_coverage).toMatchObject({
      status: 'partial', records: 3, classified: 2, missing: 1, in_flight: null,
    })
    expect(partial.classification_coverage.last_run_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
    expect(stripOf(partial, world.contractA).classification_coverage.status).toBe('complete')
    expect(stripOf(partial, world.contractC).classification_coverage.status).toBe('none')

    await insertClassificationRequest({
      world,
      scopeKind: 'department',
      scopeRef: world.closedDepartmentId,
      status: 'pending',
    })
    await drainClassificationRequests()

    const complete = await fetchMonth(world.personId, PERIOD)
    expect(complete.classification_coverage).toMatchObject({
      status: 'complete', records: 3, classified: 3, missing: 0, stale: 0, halted: 0,
      in_flight: null,
    })
    expect(complete.classification_coverage.last_run_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
  })

  it('E2E-012 · period_closed is true only when every contract’s department-month is closed', async () => {
    const world = await seedWorld(false)
    expect((await fetchMonth(world.personId, PERIOD)).classification_coverage.period_closed).toBe(false)

    // One of the two departments closed: contract C is skipped, A/B would still re-classify.
    await seedAccountingPeriodFixture({ departmentId: world.departmentId, yearMonth: PERIOD, status: 'closed' })
    expect((await fetchMonth(world.personId, PERIOD)).classification_coverage.period_closed).toBe(false)

    // Another month's close does not lock this one.
    await seedAccountingPeriodFixture({ departmentId: world.closedDepartmentId, yearMonth: '2026-04', status: 'closed' })
    expect((await fetchMonth(world.personId, PERIOD)).classification_coverage.period_closed).toBe(false)

    await seedAccountingPeriodFixture({ departmentId: world.closedDepartmentId, yearMonth: PERIOD, status: 'closed' })
    expect((await fetchMonth(world.personId, PERIOD)).classification_coverage.period_closed).toBe(true)
  })

  it('shows request precedence and the known Arabic failure for the person-month scope', async () => {
    const world = await seedWorld(false)
    const runningDepartment = await insertClassificationRequest({
      world,
      scopeKind: 'department',
      scopeRef: world.departmentId,
      status: 'running',
    })
    const pendingContract = await insertClassificationRequest({
      world,
      scopeKind: 'contract',
      scopeRef: world.contractA,
      status: 'pending',
    })

    const running = await fetchMonth(world.personId, PERIOD)
    expect(running.classification_coverage.in_flight).toBe('running')

    await ownerPool().query(
      `UPDATE classification_request SET status = 'complete', finished_at = now() WHERE id = $1`,
      [runningDepartment],
    )
    const pending = await fetchMonth(world.personId, PERIOD)
    expect(pending.classification_coverage.in_flight).toBe('pending')

    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'failed', started_at = now(), finished_at = now(),
              last_error_code = 'no_active_rule_set'
        WHERE id = $1`,
      [pendingContract],
    )
    const failed = await fetchMonth(world.personId, PERIOD)
    expect(failed.classification_coverage).toMatchObject({
      in_flight: 'failed',
      in_flight_error: 'لا توجد مجموعة قواعد فعّالة لهذا الشهر',
    })

    await ownerPool().query(
      `UPDATE classification_request SET status = 'complete' WHERE id = $1`,
      [pendingContract],
    )
    await insertClassificationRequest({
      world,
      scopeKind: 'contract',
      scopeRef: world.contractB,
      status: 'failed',
      errorCode: 'merged_into_pending',
    })
    const merged = await fetchMonth(world.personId, PERIOD)
    expect(merged.classification_coverage.in_flight).toBeNull()
  })
})
