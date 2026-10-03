import { describe, expect, it } from 'vitest'
import type { RunClassificationQuery } from '@tajwal/contracts'
import {
  createClassificationRunner,
  createClassificationTriggerDispatcher,
  NeverLocked,
  type ClassificationTrigger,
  type ClassificationTriggerDispatchResult,
  type PeriodLock,
} from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceAdjustmentFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedOvertimeAuthorizationFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createAccountingPeriodLock } from '../../../src/money/payroll/close/lock.js'

/**
 * `gate.md` §2, `gates/p4/reclassify-triggers-idempotent.spec.ts`:
 *
 *   > re-running with unchanged inputs writes nothing and creates no trace (`input_hash`); an
 *   > attendance adjustment, a flip touching the date, a holiday-recognition change, an
 *   > authorisation revoke and a midnight decision each trigger exactly the affected records
 *   > with the right `trigger_kind`; a `NeverLocked` → locked hook makes the run report
 *   > `locked_skipped` without writing.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The five triggers go through
 *   `createClassificationTriggerDispatcher().dispatch(trigger, ctx)` — the P4-FIX-04 typed
 *   subscription seam — which throws `owedBy('ClassificationTriggerDispatcher', 'P4-T09')`. The
 *   idempotency and lock cases call `createClassificationRunner(...)`, which throws
 *   `owedBy('ClassificationRunner', 'P4-T09')`.
 * - **Reaches the writer.** Each case performs its REAL phase-2/3 source mutation first
 *   (`seedAttendanceAdjustmentFixture`, `seedRosterCoverFixture`, `seedHolidayFixture`,
 *   `seedOvertimeAuthorizationFixture`, a `midnight_ph_decision` insert), then dispatches the
 *   exact typed trigger and asserts the affected response + persisted `trigger_kind`.
 * - **Golden not from the SUT.** spec §2.9's trigger table, the FIX-04 union payloads and the
 *   `CLASSIFICATION_RUN_TRIGGER_KINDS` vocabulary.
 * - **Negative control is reachable.** `NeverLocked` (nothing skipped) vs an injected
 *   `AlwaysLocked` (everything skipped) pull in opposite directions.
 * - **`locked_skipped` is a persisted run-row fact.** P4-FIX-05 landed
 *   `classification_run.locked_skipped` (`INTEGER NOT NULL DEFAULT 0`) and its
 *   `classificationRunRowSchema` field; `RunClassificationResponse` intentionally stays the
 *   strict asynchronous `{run_id}`. The lock case therefore reads the PERSISTED
 *   `classification_run` row by the returned `run_id` and asserts `locked_skipped === 1`, not a
 *   response field or a local extension.
 * - **Pins sourced.** spec §2.9, spec §4, PD-348, PD-347.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const PERIOD = '2026-05'
const DATE = '2026-05-14'

const CTX: WriteContext = {
  actorId: 'p4-t09',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t09-triggers',
}

class AlwaysLocked implements PeriodLock {
  isLocked(_contractId: string, _entryDate: string): Promise<boolean> {
    return Promise.resolve(true)
  }
}

type World = { personId: string; contractId: string; departmentId: string; recordId: string }

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: DATE,
    payableSeconds: 10 * HOUR,
  })
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  return {
    personId: person.id,
    contractId: contract.id,
    departmentId: org.openDepartmentId,
    recordId: record.id,
  }
}

async function newestRun(): Promise<{ id: string; trigger_kind: string; scope_ref: string; record_count: number } | undefined> {
  const { rows } = await ownerPool().query<{ id: string; trigger_kind: string; scope_ref: string; record_count: number }>(
    `SELECT id, trigger_kind, scope_ref, record_count FROM classification_run
      ORDER BY started_at DESC LIMIT 1`,
  )
  return rows[0]
}

async function traceCount(): Promise<string> {
  const { rows } = await ownerPool().query<{ n: string }>(`SELECT count(*)::text AS n FROM resolution_trace`)
  return rows[0]?.n ?? '0'
}

async function dispatch(trigger: ClassificationTrigger): Promise<ClassificationTriggerDispatchResult> {
  return createClassificationTriggerDispatcher().dispatch(trigger, CTX)
}

describe('reclassify-triggers-idempotent · the §2.9 triggers, idempotency and locks', () => {
  it('this phase’s lock default is NeverLocked; a locked PeriodLock is expressible', async () => {
    expect(await new NeverLocked().isLocked('c', DATE)).toBe(false)
    expect(await new AlwaysLocked().isLocked('c', DATE)).toBe(true)
  })

  it('an attendance adjustment dispatches attendance_change and reclassifies the one record', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'P4T09ADJ' })
    await seedAttendanceAdjustmentFixture({
      attendanceRecordId: world.recordId,
      kind: 'correction',
      fromSeconds: 10 * HOUR,
      toSeconds: 9 * HOUR,
      reasonCodeId,
    })

    // RED HERE: `createClassificationTriggerDispatcher()` throws `owedBy(…, 'P4-T09')`.
    const result = await dispatch({ kind: 'attendance_change', attendanceRecordId: world.recordId })

    expect(result.reclassified).toHaveLength(1)
    expect(result.reclassified[0]?.day_classification.attendance_record_id).toBe(world.recordId)
    expect(result.runs).toHaveLength(0)
    expect((await newestRun())?.trigger_kind).toBe('attendance_change')
  })

  it('a roster change dispatches roster_change over the affected contract range', async () => {
    const world = await seedWorld()
    // The real source mutation: a roster (re)generation touching the contract-date range.
    await seedRosterCoverFixture({ contractIds: [world.contractId], period: PERIOD, hours: 8 })

    const result = await dispatch({
      kind: 'roster_change',
      employmentContractId: world.contractId,
      fromDate: '2026-05-01',
      toDate: '2026-05-31',
    })

    expect(result.runs.length).toBeGreaterThanOrEqual(1)
    const runId = result.runs[0]!.run_id
    const { rows } = await ownerPool().query<{ trigger_kind: string; scope_ref: string }>(
      `SELECT trigger_kind, scope_ref FROM classification_run WHERE id = $1`,
      [runId],
    )
    expect(rows[0]?.trigger_kind).toBe('roster_change')
    expect(rows[0]?.scope_ref).toBe(world.contractId)
  })

  it('a holiday-recognition change dispatches holiday_change', async () => {
    const world = await seedWorld()
    await seedHolidayFixture({ dates: ['2026-05-15'], nameAr: 'عطلة اختبار P4-T09' })

    const result = await dispatch({ kind: 'holiday_change', scope: 'date', dates: ['2026-05-15'] })

    expect(result.runs.length).toBeGreaterThanOrEqual(1)
    const { rows } = await ownerPool().query<{ trigger_kind: string }>(
      `SELECT trigger_kind FROM classification_run WHERE id = $1`,
      [result.runs[0]!.run_id],
    )
    expect(rows[0]?.trigger_kind).toBe('holiday_change')
    // `world` is referenced so the seeded contract/roster is the affected world.
    expect(world.contractId).toBeTruthy()
  })

  it('an authorisation revoke dispatches authorisation_change with its real scope and range', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'P4T09REV' })
    const authorisation = await seedOvertimeAuthorizationFixture({
      departmentId: world.departmentId,
      fromDate: '2026-05-01',
      toDate: '2026-05-31',
      status: 'revoked',
      revokedBy: 'p4-t09-reviewer',
      revokedAt: '2026-05-20T12:00:00+03:00',
      revokeReasonCodeId: reasonCodeId,
    })

    const result = await dispatch({
      kind: 'authorisation_change',
      authorisationId: authorisation.id,
      scope: { kind: 'department_period', ref: world.departmentId },
      fromDate: '2026-05-01',
      toDate: '2026-05-31',
    })

    expect(result.runs.length).toBeGreaterThanOrEqual(1)
    const { rows } = await ownerPool().query<{ trigger_kind: string }>(
      `SELECT trigger_kind FROM classification_run WHERE id = $1`,
      [result.runs[0]!.run_id],
    )
    expect(rows[0]?.trigger_kind).toBe('authorisation_change')
  })

  it('a midnight decision dispatches midnight_decision and reclassifies the one record', async () => {
    const world = await seedWorld()
    // The real source mutation: a written midnight_ph_decision for the record, with an open
    // queue item (its subject row) — the same shape midnight-decision-audit seeds.
    await ownerPool().query(
      `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ('RS-P4-T09TRIG', default_legal_entity_id(), 'p4 trigger midnight', 'system', 'draft', 1, 'fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
       VALUES ('CRUN-P4-T09TRIG', default_legal_entity_id(), 'record', $1, $2, 'manual', 'running', 'RS-P4-T09TRIG')`,
      [world.recordId, PERIOD],
    )
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
       SELECT 'DC-T09TRIG', default_legal_entity_id(), $1, $2, $3, $4::date, 43200, 'work',
              50400, 28800, 21600, 0, 0, 0, 21600, 0, true, 'overtime_first', 'RS-P4-T09TRIG', 1,
              NULL, 'roster_comparison', false, true, '{}'::jsonb, NULL, 'p4-t09trig', 'CRUN-P4-T09TRIG'`,
      [world.recordId, world.contractId, world.personId, DATE],
    )
    const item = await seedReviewQueueItemFixture({
      kind: 'midnight_ph_choice',
      subjectRef: { attendance_record_id: world.recordId },
      status: 'resolved',
      resolutionKind: 'candidate_chosen',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'P4T09MPH' })
    await ownerPool().query(
      `INSERT INTO midnight_ph_decision
         (id, legal_entity_id, day_classification_id, review_item_id, first_pass,
          computed_overtime_first, computed_basic_first, weighted_hours_delta, default_source,
          chosen_source, decided_by, reason_code_id)
       VALUES ('MPD-T09TRIG', default_legal_entity_id(), 'DC-T09TRIG', $1, '{}'::jsonb, '{}'::jsonb,
               '{}'::jsonb, '{"overtime_first":"0","basic_first":"0"}'::jsonb, 'overtime_first',
               'basic_first', 'p4-t09', $2)`,
      [item.id, reasonCodeId],
    )

    const result = await dispatch({ kind: 'midnight_decision', attendanceRecordId: world.recordId })

    expect(result.reclassified).toHaveLength(1)
    expect(result.reclassified[0]?.day_classification.attendance_record_id).toBe(world.recordId)
    expect(result.runs).toHaveLength(0)
    expect((await newestRun())?.trigger_kind).toBe('midnight_decision')
  })

  it('re-running with an equal input hash writes no new day row and no new resolution_trace', async () => {
    const world = await seedWorld()
    // RED HERE: `createClassificationRunner(...)` throws `owedBy(..., 'P4-T09')`.
    const runner = createClassificationRunner()
    const first = await runner.reclassify(world.recordId, CTX)
    const afterFirstDay = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE attendance_record_id = $1`,
      [world.recordId],
    )
    const afterFirstTrace = await traceCount()

    const second = await runner.reclassify(world.recordId, CTX)
    expect(second.day_classification.id).toBe(first.day_classification.id)
    const afterSecondDay = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE attendance_record_id = $1`,
      [world.recordId],
    )
    expect(afterSecondDay.rows[0]?.n, 'no new day row').toBe(afterFirstDay.rows[0]?.n)
    expect(await traceCount(), 'no new resolution_trace on an equal hash').toBe(afterFirstTrace)
  })

  it('reclassifies when only the pair gaps change while the earliest/latest envelope stays equal', async () => {
    const world = await seedWorld()
    // WHY THESE CLOCKS, AND WHY THEY ARE NOT 08:00/12:00 ANY MORE.
    //
    // `seedWorld` asks for `payableSeconds: 10 * HOUR` and names no hours, so the fixture
    // writes the record its standard segment-backed way (PD-673 R1, owner ruling 1): a derived
    // 12:00 → 20:00 `device` segment. `punch_pair_one_manual_per_person_start` (1150) is UNIQUE
    // on `(person_id, entry_date, in_at)` for every row with no `in_event_id` and no
    // supersede — which is the derived row, and a `manual` row alike. So a second pair opening at
    // 12:00 is a fixture collision with the day's own evidence, not a statement about the
    // classifier: the case died on 23505 while seeding, before the runner was ever asked.
    //
    // The two pairs below therefore sit CLEAR of the derived day (they end at 12:00, and a
    // segment range is half-open, so [07:00, 12:00) and [12:00, 20:00) do not overlap and R7's
    // exclusion constraint stays quiet). Everything this case is actually about is untouched:
    // two versions of the same day, same total, same envelope, different inter-pair gap.
    const originalPairs = await Promise.all([
      seedPunchPairFixture({
        personId: world.personId,
        employmentContractId: world.contractId,
        entryDate: DATE,
        inAt: `${DATE}T03:00:00+03:00`,
        outAt: `${DATE}T06:00:00+03:00`,
        pairingMethod: 'manual',
      }),
      seedPunchPairFixture({
        personId: world.personId,
        employmentContractId: world.contractId,
        entryDate: DATE,
        inAt: `${DATE}T07:00:00+03:00`,
        outAt: `${DATE}T12:00:00+03:00`,
        pairingMethod: 'manual',
      }),
    ])
    const runner = createClassificationRunner()
    const first = await runner.reclassify(world.recordId, CTX)
    const firstTraceCount = Number(await traceCount())
    const { rows: before } = await ownerPool().query<{ input_hash: string }>(
      'SELECT input_hash FROM day_classification WHERE attendance_record_id = $1',
      [world.recordId],
    )

    // Both versions total eight hours and keep the envelope at 03:00–12:00; only the
    // inter-pair gaps move. The runner must see the exact intervals in its input hash.
    //
    // ORDER MATTERS since PD-673 R7: `punch_pair_effective_segments_do_not_overlap` (migration
    // 1151) refuses two effective segments of one person that overlap, and this UPDATE is its
    // own autocommitting statement, so the constraint is checked when that statement ends.
    // Widening the first pair first (06:00 → 08:00) would transiently overlap the still-untouched
    // second pair (07:00–12:00) and die on 23P01. Moving the second pair's start out of the way
    // first (07:00 → 09:00) then widening the first (06:00 → 08:00) reaches the SAME final state
    // — 03:00–08:00 and 09:00–12:00, a one-hour gap moved from 06:00–07:00 to 08:00–09:00 —
    // with no intermediate overlap, which is exactly the condition R7 makes legal.
    await ownerPool().query(
      `UPDATE punch_pair
          SET in_at = $2::timestamptz, duration_seconds = 10800
        WHERE id = $1`,
      [originalPairs[1]!.id, `${DATE}T09:00:00+03:00`],
    )
    await ownerPool().query(
      `UPDATE punch_pair
          SET out_at = $2::timestamptz, duration_seconds = 18000
        WHERE id = $1`,
      [originalPairs[0]!.id, `${DATE}T08:00:00+03:00`],
    )

    const second = await runner.reclassify(world.recordId, CTX)
    const { rows: after } = await ownerPool().query<{ input_hash: string }>(
      'SELECT input_hash FROM day_classification WHERE attendance_record_id = $1',
      [world.recordId],
    )
    expect(second.day_classification.id).toBe(first.day_classification.id)
    expect(after[0]?.input_hash).not.toBe(before[0]?.input_hash)
    expect(await traceCount()).toBe(String(firstTraceCount + 1))
  })

  it('a changed input updates the same day row and appends exactly one new resolution_trace', async () => {
    const world = await seedWorld()
    const runner = createClassificationRunner()
    const first = await runner.reclassify(world.recordId, CTX)
    const afterFirstTrace = Number(await traceCount())

    // The payable-only trigger forbids a bare UPDATE, including from the owner role. This is
    // the same transaction-local writer flag the production payable service uses; the case is
    // changing one real §2.1 input, not bypassing the database invariant.
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
      await client.query(
        `UPDATE attendance_record SET payable_seconds = payable_seconds + 3600 WHERE id = $1`,
        [world.recordId],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    const second = await runner.reclassify(world.recordId, CTX)

    expect(second.day_classification.id, 'same row, updated in place').toBe(first.day_classification.id)
    expect(await traceCount(), 'exactly one new trace').toBe(String(afterFirstTrace + 1))
    expect(second.day_classification.trace_id).not.toBe(first.day_classification.trace_id)
  })

  it('a locked period reports locked_skipped and writes no day_classification', async () => {
    const world = await seedWorld()
    const query: RunClassificationQuery = { scope: 'contract', ref: world.contractId, period: PERIOD }

    // The injectable PeriodLock (P4-FIX-04): everything is locked.
    const lockedRunner = createClassificationRunner({ periodLock: new AlwaysLocked() })
    const { run_id } = await lockedRunner.run(query, CTX)

    // The run row (not the strict `{run_id}` response) persists the skip count (P4-FIX-05).
    const { rows: runs } = await ownerPool().query<{ trigger_kind: string; locked_skipped: number }>(
      `SELECT trigger_kind, locked_skipped FROM classification_run WHERE id = $1`,
      [run_id],
    )
    expect(runs[0]?.locked_skipped, 'the persisted run row reports the locked skip').toBe(1)
    expect(runs[0]?.trigger_kind).toBeDefined()

    // And nothing was written.
    const { rows: days } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = $1`,
      [world.contractId],
    )
    expect(days[0]?.n, 'a locked contract-day is not reclassified').toBe('0')
  })

  it('the production period lock skips a proposed month and writes no day_classification', async () => {
    const world = await seedWorld()
    await seedAccountingPeriodFixture({ departmentId: world.departmentId, yearMonth: PERIOD, status: 'proposed' })

    const { run_id } = await createClassificationRunner({ periodLock: createAccountingPeriodLock() }).run(
      { scope: 'contract', ref: world.contractId, period: PERIOD },
      CTX,
    )
    const { rows: runs } = await ownerPool().query<{ locked_skipped: number }>(
      `SELECT locked_skipped FROM classification_run WHERE id = $1`,
      [run_id],
    )
    expect(runs[0]?.locked_skipped, 'the proposed department-month is reported as locked').toBe(1)

    const { rows: days } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = $1`,
      [world.contractId],
    )
    expect(days[0]?.n, 'a proposed contract-day is not reclassified').toBe('0')
  })
})
