import { AUTHORIZATION_DOCUMENT_PART, SCOPE_LEVELS, type RunClassificationQuery } from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  activateSeededRuleSet,
  seedDraftRuleSet,
  seedReasonCode,
  seedUser,
} from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedFlipEventFixture,
  seedHolidayFixture,
  seedPatternFixture,
  seedRosterCoverFixture,
  seedShiftTypesFixture,
  seedTransitionDayOverrideFixture,
  weekdayMonth,
} from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `docs/phases/phase-4-classification/spec.md` §2.9, `gate.md` §2, P4-FIX-12c.
 *
 * THE GAP THIS FILE PINS. Spec §2.9 names three more classification triggers —
 * «pattern assignment / transition day / flip» (`roster_change`), «holiday calendar or
 * client recognition change» (`holiday_change`) and «overtime authorisation create/revoke»
 * (`authorisation_change`). `createClassificationTriggerDispatcher()`
 * (`operations/classification/triggers.ts`) maps each to its EXACT runner selection and
 * `reclassify-triggers-idempotent.spec.ts` proves that CALLING it works — but no production
 * writer calls it (`grep -rn '\.dispatch(' api/src` is empty). A roster flip, a holiday
 * recognition edit or an authorisation revoke today leaves every `day_classification` it
 * should have changed stale, with no `classification_run` at all. The 15 Sep 2026 gate
 * review (`docs/handoffs/2026-09-15-p4-t14-gate.md`, repair scope 6) records this as an
 * open repair.
 *
 * WHAT THIS FILE IS. A RED-ONLY pin, not an implementation: every `it()` drives a REAL
 * phase-2/3 writer (its HTTP route or — where no route exists — its fixture/service), then
 * asserts on `classification_run` / `day_classification` / `resolution_trace` afterwards.
 * On the current tree the writer never dispatches, so these fail with THIS file's own
 * assertion messages (`no roster_change classification_run …`), never with an import,
 * fixture, FK or schema error.
 *
 * §2.5 A. **Red for the right reason.** The writers themselves work today (the routes
 * answer 2xx); the missing thing is the run and the refreshed row, and that is what each
 * failure names. **Reaches the writer.** No fixture writes a `classification_run`,
 * `resolution_trace` or `day_classification` row; the only classification writes come from
 * the runner the writer would call. **Golden not from the SUT.** The pins come from spec
 * §2.9, from `triggers.ts`'s own scope mapping and from `0402`'s `classification_run`
 * CHECK vocabulary. **Negative control is reachable.** Every case carries an untouched
 * contract/period/date whose run and trace must NOT move. **Pins sourced.** spec §2.9,
 * `0402_midnight_ph_decision_and_runs.sql` (`status IN ('running','complete','failed')`
 * — the contract writes `complete`, never the task brief's loose `completed`),
 * `triggers.ts`, gate.md §2.
 */

const HOUR = 3600
const PERIOD = '2026-05'
const ENTRY_DATE = '2026-05-20'
/** A pattern REST day: a holiday cannot convert it (PD-66), so recognition is the only lever. */
const REST_DAY = '2026-05-27'

/**
 * The clock `today()` reads for the flip's forward-only guard. Frozen to a business day in
 * the classified month, exactly as `g4-single-employee-midmonth-flip.spec.ts` freezes it:
 * only `Date` is faked, timers stay real, so pg, supertest and Nest are untouched.
 */
const EDIT_DAY_INSTANT = '2026-05-10T06:00:00Z' // 09:00 in Asia/Amman
const FLIP_EFFECTIVE = '2026-05-14'

const CTX: WriteContext = {
  actorId: 'p4-fix-12c',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-fix-12c-writer-triggers',
}

// --------------------------------------------------------------- run / row readers

type RunRow = {
  id: string
  trigger_kind: string
  scope_kind: string
  scope_ref: string
  period: string
  triggered_by: string | null
  status: string
  record_count: number
  changed_count: number
  unchanged_count: number
  halted_count: number
  halts: Array<Record<string, unknown>>
}

type DayRow = {
  trace_id: string | null
  roster_seconds: number | null
  basic_seconds: number
  overtime_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  holiday_seconds: number
  roster_day_kind: string
}

const RUN_COLUMNS = `id, trigger_kind, scope_kind, scope_ref, period, triggered_by, status,
       record_count, changed_count, unchanged_count, halted_count, halts`

async function allRuns(): Promise<RunRow[]> {
  const { rows } = await ownerPool().query<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM classification_run ORDER BY started_at, id`,
  )
  return rows
}

async function runIdSet(): Promise<Set<string>> {
  const { rows } = await ownerPool().query<{ id: string }>('SELECT id FROM classification_run')
  return new Set(rows.map((row) => row.id))
}

/** Every run created SINCE the baseline — never a same-millisecond timestamp comparison. */
async function runsSince(baseline: Set<string>): Promise<RunRow[]> {
  return (await allRuns()).filter((run) => !baseline.has(run.id))
}

async function dayRow(attendanceRecordId: string): Promise<DayRow> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT trace_id, roster_seconds, basic_seconds, overtime_seconds,
            authorised_overtime_seconds, unauthorised_overtime_seconds, holiday_seconds,
            roster_day_kind
       FROM day_classification WHERE attendance_record_id = $1`,
    [attendanceRecordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no day_classification for attendance_record ${attendanceRecordId}`)
  return row
}

async function traceIdOf(attendanceRecordId: string): Promise<string | null> {
  return (await dayRow(attendanceRecordId)).trace_id
}

async function traceCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM resolution_trace',
  )
  return Number(rows[0]?.n ?? '0')
}

type QueueRow = {
  id: string
  status: string
  resolution_kind: string | null
  resolution_ref: Record<string, unknown> | null
  resolved_by: string | null
  resolved_at: Date | null
}

async function queueItemsFor(
  employmentContractId: string,
  entryDate: string,
): Promise<QueueRow[]> {
  const { rows } = await ownerPool().query<QueueRow>(
    `SELECT id, status, resolution_kind, resolution_ref, resolved_by, resolved_at
       FROM review_queue_item
      WHERE kind = 'unauthorised_overtime'
        AND subject_ref->>'employment_contract_id' = $1
        AND subject_ref->>'entry_date' = $2
      ORDER BY detected_at, id`,
    [employmentContractId, entryDate],
  )
  return rows
}

// ------------------------------------------------------------------- the writers

function putAssignment(
  agent: Agent,
  args: { contractId: string; departmentId: string; patternId: string; validFrom: string; reason?: string },
): Promise<Response> {
  return agent.put('/api/assignments').send({
    employment_contract_id: args.contractId,
    department_id: args.departmentId,
    roster_pattern_id: args.patternId,
    valid_from: args.validFrom,
    valid_to: null,
    reason: args.reason ?? 'إعادة إسناد اختبار P4-FIX-12c',
  })
}

function expectAccepted(response: { status: number; text: string }, what: string): void {
  expect(
    response.status,
    `${what} must not be refused before its classification side effect can be observed — ` +
      `got ${response.status} (${response.text})`,
  ).toBeLessThan(300)
  expect(response.status, `${what} must be 2xx`).toBeGreaterThanOrEqual(200)
}

async function classifyDepartment(departmentId: string): Promise<void> {
  const query: RunClassificationQuery = { scope: 'department', ref: departmentId, period: PERIOD }
  await createClassificationRunner().run(query, CTX)
}

// --------------------------------------------------------------------- the worlds

type RosterWorld = {
  actorId: string
  agent: Agent
  departmentId: string
  contractA: string
  contractB: string
  personA: string
  personB: string
  recordA: string
  recordB: string
  coverPatternId: string
  replacementPatternId: string
}

/**
 * Two contracts on one department, one month of coverage, one record each, an active system
 * rule set backdated into the period. The seed-time cover writes enqueue (contract, period)
 * pairs for BOTH contracts; `primeRefreshQueue` below consumes them so the write under test
 * is the only NEW dirt in the queue.
 */
async function seedRosterWorld(): Promise<RosterWorld> {
  const staff = await app.asStaff()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const personA = await seedPersonFixture({ n: 1 })
  const personB = await seedPersonFixture({ n: 2 })
  const contractA = await seedContractFixture({
    n: 1,
    personId: personA.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: personB.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })

  const cover = await seedRosterCoverFixture({
    contractIds: [contractA.id, contractB.id],
    period: PERIOD,
    hours: 8,
  })
  const shifts = await seedShiftTypesFixture()
  const replacement = await seedPatternFixture({
    n: 21,
    id: 'PTRN-P4FIX12C-REPL',
    code: 'P4FIX12C-REPL',
    nameAr: 'نمط بديل ١٢ ساعة',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: weekdayMonth(PERIOD, { hours: 12, shiftTypeId: shifts.dailyId }),
  })

  const recordA = await seedAttendanceRecordFixture({
    employmentContractId: contractA.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 10 * HOUR,
  })
  const recordB = await seedAttendanceRecordFixture({
    employmentContractId: contractB.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 10 * HOUR,
  })

  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )

  return {
    actorId: staff.userAccountId,
    agent: staff.agent,
    departmentId: org.openDepartmentId,
    contractA: contractA.id,
    contractB: contractB.id,
    personA: personA.id,
    personB: personB.id,
    recordA: recordA.id,
    recordB: recordB.id,
    coverPatternId: cover.patternId,
    replacementPatternId: replacement.id,
  }
}

/**
 * The seed-time cover's own enqueue is consumed by a real writer's drain (a no-op
 * re-assignment of the CONTROL contract), so the test's real write is the only new dirt.
 * A production process would have consumed it long before; the anti-join is per consumer,
 * and without this every writer's first drain would classify the untouched contract too.
 */
async function primeRefreshQueue(world: RosterWorld): Promise<void> {
  // `valid_from` must be STRICTLY inside the standing segment: an equal start is the one
  // shape `PgAssignmentService.put` refuses as `AssignmentOverlap` (assignment.service.ts:179).
  const response = await putAssignment(world.agent, {
    contractId: world.contractB,
    departmentId: world.departmentId,
    patternId: world.coverPatternId,
    validFrom: `${PERIOD}-02`,
    reason: 'تهيئة طابور التحديث',
  })
  expectAccepted(response, 'the priming no-op assignment')
}

// ------------------------------------------------------------------------ the app

let app: TestApp

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(EDIT_DAY_INSTANT))
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
  vi.useRealTimers()
})

beforeEach(() => {
  vi.setSystemTime(new Date(EDIT_DAY_INSTANT))
})

describe('writer-triggers-classification · the §2.9 writers actually dispatch (P4-FIX-12c)', () => {
  it('ROSTER/assignment · PUT /assignments opens one roster_change run for the touched contract-period and refreshes its record', async () => {
    const world = await seedRosterWorld()
    await classifyDepartment(world.departmentId)
    await primeRefreshQueue(world)

    const baseline = await runIdSet()
    const traceABefore = await traceIdOf(world.recordA)
    const traceBBefore = await traceIdOf(world.recordB)

    const response = await putAssignment(world.agent, {
      contractId: world.contractA,
      departmentId: world.departmentId,
      patternId: world.replacementPatternId,
      validFrom: '2026-05-15',
    })
    expectAccepted(response, 'PUT /assignments')

    const fresh = await runsSince(baseline)
    const aRuns = fresh.filter(
      (run) =>
        run.trigger_kind === 'roster_change' &&
        run.scope_kind === 'contract' &&
        run.scope_ref === world.contractA &&
        run.period === PERIOD,
    )
    expect(
      aRuns,
      `no roster_change classification_run for contract ${world.contractA} × ${PERIOD} after ` +
        'PUT /assignments — the assignment writer must dispatch roster_change in its own ' +
        'transaction (spec §2.9, P4-FIX-12c)',
    ).toHaveLength(1)
    expect(aRuns[0]?.status, 'the triggered run must be complete').toBe('complete')
    expect(
      aRuns[0]?.triggered_by,
      'the triggered run must name the writing actor',
    ).toBe(world.actorId)

    const bRuns = fresh.filter(
      (run) => run.trigger_kind === 'roster_change' && run.scope_ref === world.contractB,
    )
    expect(
      bRuns,
      `an UNTOUCHED contract (${world.contractB}) must gain no roster_change run`,
    ).toHaveLength(0)

    expect(
      (await traceIdOf(world.recordA)),
      'the touched contract-period’s record must carry a NEW resolution_trace',
    ).not.toBe(traceABefore)
    expect(
      (await dayRow(world.recordA)).roster_seconds,
      'the record must be reclassified against the replacement 12 h pattern',
    ).toBe(12 * HOUR)
    expect(
      await traceIdOf(world.recordB),
      'an UNTOUCHED contract’s record must carry NO new trace',
    ).toBe(traceBBefore)
  })

  it('ROSTER/transition-day · a transition-day override on a classified date refreshes that record and opens the run', async () => {
    const world = await seedRosterWorld()
    await classifyDepartment(world.departmentId)

    const baseline = await runIdSet()
    const traceBefore = await traceIdOf(world.recordA)

    // No production route writes a standalone `transition_day_override` — v1.1 generates it
    // in the flip's own transaction; the fixture is the only other writer, and it sets the
    // same transaction-local flag migration 0200 demands. Its AFTER trigger enqueues the
    // (contract, period) pair exactly as the flip's write would.
    const flipEvent = await seedFlipEventFixture({
      n: 31,
      actorId: world.actorId,
      effectiveFrom: ENTRY_DATE,
      scopeKind: 'contract',
      scopeRef: world.contractA,
      newPatternId: world.replacementPatternId,
    })
    await seedTransitionDayOverrideFixture({
      n: 31,
      employmentContractId: world.contractA,
      date: ENTRY_DATE,
      seconds: 12 * HOUR,
      dayKind: 'work',
      ruleApplied: 'split_at_handover',
      outgoingPatternId: world.coverPatternId,
      incomingPatternId: world.replacementPatternId,
      outgoingSeconds: 8 * HOUR,
      incomingSeconds: 4 * HOUR,
      flipEventId: flipEvent.id,
    })
    // The drain is global (`outstandingRefreshPairs` reads every outstanding pair for the
    // consumer, not only the dirtier's own), so a real writer's drain picks the override's
    // pair up — the same interactive path spec §2.4 requires.
    await primeRefreshQueue(world)

    const fresh = await runsSince(baseline)
    const aRuns = fresh.filter(
      (run) =>
        run.trigger_kind === 'roster_change' &&
        run.scope_kind === 'contract' &&
        run.scope_ref === world.contractA &&
        run.period === PERIOD,
    )

    expect(
      aRuns,
      `no roster_change classification_run for contract ${world.contractA} × ${PERIOD} after a ` +
        'transition-day override — the roster writer must dispatch roster_change (spec §2.9)',
    ).toHaveLength(1)
    expect(
      (await traceIdOf(world.recordA)),
      'the override changes the record’s roster input, so it must carry a NEW trace',
    ).not.toBe(traceBefore)
    expect(
      (await dayRow(world.recordA)).roster_seconds,
      'the record must be reclassified against the override’s 12 h day',
    ).toBe(12 * HOUR)
  })

  it('ROSTER/flip · a confirmed flip over HTTP opens the roster_change run and refreshes the affected contract', async () => {
    const world = await seedRosterWorld()
    await classifyDepartment(world.departmentId)
    await primeRefreshQueue(world)

    const baseline = await runIdSet()
    const traceABefore = await traceIdOf(world.recordA)
    const traceBBefore = await traceIdOf(world.recordB)

    const previewBody = {
      scope_kind: 'contract',
      scope_ref: world.contractA,
      effective_from: FLIP_EFFECTIVE,
      new_pattern_id: world.replacementPatternId,
      transition_day_rule: 'split_at_handover',
      reason: 'قلب روستر اختباري P4-FIX-12c',
    }
    const preview = await world.agent.post('/api/flips?preview=true').send(previewBody)
    expect(
      preview.status,
      `POST /api/flips?preview=true must succeed before the confirm can be observed — ` +
        `got ${preview.status} (${preview.text})`,
    ).toBe(201)
    const previewId = (preview.body as { preview_id?: string }).preview_id
    expect(typeof previewId, 'a preview must carry its id').toBe('string')

    const confirm = await world.agent
      .post('/api/flips')
      .send({ preview_id: previewId, reason: 'قلب روستر اختباري P4-FIX-12c' })
    expectAccepted(confirm, 'POST /api/flips (confirm)')

    const fresh = await runsSince(baseline)
    const aRuns = fresh.filter(
      (run) =>
        run.trigger_kind === 'roster_change' &&
        run.scope_kind === 'contract' &&
        run.scope_ref === world.contractA &&
        run.period === PERIOD,
    )
    expect(
      aRuns,
      `no roster_change classification_run for contract ${world.contractA} × ${PERIOD} after a ` +
        'confirmed flip — the flip must dispatch roster_change in its own transaction ' +
        '(spec §2.9, P4-FIX-12c)',
    ).toHaveLength(1)
    expect(aRuns[0]?.status, 'the triggered run must be complete').toBe('complete')
    expect(aRuns[0]?.triggered_by, 'the triggered run must name the writing actor').toBe(
      world.actorId,
    )

    const bRuns = fresh.filter(
      (run) => run.trigger_kind === 'roster_change' && run.scope_ref === world.contractB,
    )
    expect(bRuns, 'a flip of one contract must not classify another').toHaveLength(0)
    expect(
      (await dayRow(world.recordA)).roster_seconds,
      'the flipped contract’s record must be reclassified against the incoming pattern',
    ).toBe(12 * HOUR)
    expect(
      await traceIdOf(world.recordA),
      'the affected record must carry a NEW resolution_trace',
    ).not.toBe(traceABefore)
    expect(await traceIdOf(world.recordB), 'the untouched contract keeps its trace').toBe(
      traceBBefore,
    )
  })

  it('NEVER REFUSED · a subject halt in a triggered run leaves the write successful and the run complete', async () => {
    const world = await seedHaltWorld()
    await classifyDepartment(world.departmentId)
    await primeRefreshQueue(world)

    const baseline = await runIdSet()

    const response = await putAssignment(world.agent, {
      contractId: world.tiedContractId,
      departmentId: world.departmentId,
      patternId: world.replacementPatternId,
      validFrom: '2026-05-15',
    })
    expect(
      response.status,
      `a subject halt inside the triggered classification must NOT fail the write — got ` +
        `${response.status} (${response.text})`,
    ).toBe(200)

    const fresh = await runsSince(baseline)
    const tiedRuns = fresh.filter(
      (run) =>
        run.trigger_kind === 'roster_change' &&
        run.scope_ref === world.tiedContractId &&
        run.period === PERIOD,
    )
    expect(
      tiedRuns,
      `no roster_change run for the halted contract ${world.tiedContractId} — the write must ` +
        'open a run and record the halt on it, not swallow it (spec §2.9)',
    ).toHaveLength(1)
    expect(tiedRuns[0]?.status, 'a halt halts the subject, never the run').toBe('complete')
    expect(tiedRuns[0]?.halted_count, 'the halted subject is counted').toBe(1)
    const halt = (tiedRuns[0]?.halts ?? []).find(
      (entry) => String(entry.subject) === world.tiedPersonId,
    )
    expect(halt, 'the halted subject is named in the run’s halts').toBeDefined()
    expect((halt?.rules as string[] | undefined)?.toSorted()).toEqual(
      [world.tieRuleA, world.tieRuleB].toSorted(),
    )
  })

  it('NEVER REFUSED · with no active system rule set the write succeeds and opens no run', async () => {
    const world = await seedRosterWorldWithoutRuleLayer()
    await primeRefreshQueue(world)

    // No rule set is effective for 2026-05, so the classification consumer must SKIP —
    // never throw, which would roll the roster write back (spec §2.9).
    const noRuleResponse = await putAssignment(world.agent, {
      contractId: world.contractA,
      departmentId: world.departmentId,
      patternId: world.replacementPatternId,
      validFrom: '2026-05-15',
    })
    expect(
      noRuleResponse.status,
      `a roster write with no effective system rule set must succeed — got ` +
        `${noRuleResponse.status} (${noRuleResponse.text})`,
    ).toBe(200)
    const { rows: noRuleRuns } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM classification_run
        WHERE trigger_kind = 'roster_change' AND scope_ref = $1`,
      [world.contractA],
    )
    expect(
      noRuleRuns[0]?.n,
      'no active system rule set means no classification_run is created (spec §2.9)',
    ).toBe('0')

    // The positive control: the SAME write, once a rule set IS effective, must open a run.
    // Without this half «no run» is indistinguishable from a broken writer.
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const controlResponse = await putAssignment(world.agent, {
      contractId: world.contractB,
      departmentId: world.departmentId,
      patternId: world.coverPatternId,
      validFrom: '2026-05-15',
    })
    expectAccepted(controlResponse, 'the positive-control assignment write')
    const { rows: controlRuns } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM classification_run
        WHERE trigger_kind = 'roster_change' AND scope_ref = $1`,
      [world.contractB],
    )
    expect(
      controlRuns[0]?.n,
      'with an effective rule set the same write must open a roster_change run — the ' +
        'classification consumer is absent today (P4-FIX-12c)',
    ).not.toBe('0')
  })

  it('IDEMPOTENT · re-saving the same assignment writes no new trace and reports every record unchanged', async () => {
    const world = await seedRosterWorld()
    await classifyDepartment(world.departmentId)
    await primeRefreshQueue(world)

    const baseline = await runIdSet()
    const tracesBefore = await traceCount()
    const traceBefore = await traceIdOf(world.recordA)

    const response = await putAssignment(world.agent, {
      contractId: world.contractA,
      departmentId: world.departmentId,
      patternId: world.coverPatternId,
      validFrom: `${PERIOD}-02`,
      reason: 'إعادة حفظ دون تغيير',
    })
    expectAccepted(response, 'the no-op re-assignment')

    const fresh = await runsSince(baseline)
    const aRuns = fresh.filter(
      (run) =>
        run.trigger_kind === 'roster_change' &&
        run.scope_ref === world.contractA &&
        run.period === PERIOD,
    )
    expect(
      aRuns,
      `no roster_change run for the re-saved contract ${world.contractA} — even an unchanged ` +
        'write must dispatch and report (spec §2.9)',
    ).toHaveLength(1)
    expect(
      aRuns[0]?.record_count,
      'the run must count the record it looked at',
    ).toBeGreaterThan(0)
    expect(
      aRuns[0]?.unchanged_count,
      'a write that changes nothing the classification reads is unchanged_count = record_count',
    ).toBe(aRuns[0]?.record_count)
    expect(aRuns[0]?.changed_count, 'nothing changed').toBe(0)
    expect(
      await traceCount(),
      'equal input hash ⇒ NO new resolution_trace',
    ).toBe(tracesBefore)
    expect(await traceIdOf(world.recordA), 'the same row, the same trace').toBe(traceBefore)
  })

  it('HOLIDAY/create · POST /holidays on a classified work day opens a run and converts that record’s day', async () => {
    const world = await seedHolidayWorld()
    await classifyDepartment(world.departmentA)

    const baseline = await runIdSet()
    const traceBefore = await traceIdOf(world.recordA)
    const kindBefore = (await dayRow(world.recordA)).roster_day_kind

    const response = await world.agent.post('/api/holidays').send({
      calendar_id: world.calendarId,
      date: ENTRY_DATE,
      name_ar: 'عطلة اختبار P4-FIX-12c',
      block_id: null,
      length_days: 1,
      day_index: 1,
    })
    expectAccepted(response, 'POST /holidays')

    const fresh = await runsSince(baseline)
    const holidayRuns = fresh.filter(
      (run) =>
        (run.trigger_kind === 'roster_change' || run.trigger_kind === 'holiday_change') &&
        run.period === PERIOD,
    )
    expect(
      holidayRuns.length,
      `no roster_change/holiday_change classification_run for ${PERIOD} after POST /holidays ` +
        '— the holiday writer must dispatch a holiday/roster trigger (spec §2.9, P4-FIX-12c)',
    ).toBeGreaterThanOrEqual(1)

    expect(
      (await dayRow(world.recordA)).roster_day_kind,
      'the pattern day the holiday converted must be reclassified as a public holiday',
    ).toBe('public_holiday')
    expect(
      (await dayRow(world.recordA)).roster_day_kind,
      'the day must actually have changed (sanity: it was a work day)',
    ).not.toBe(kindBefore)
    expect(
      await traceIdOf(world.recordA),
      'the converted record must carry a NEW resolution_trace',
    ).not.toBe(traceBefore)
  })

  it('HOLIDAY/recognition · PUT /holidays/{id}/recognition opens a legal-entity holiday_change run restricted to that commercial contract’s contracts, and changes NO input (PD-349)', async () => {
    const world = await seedHolidayWorld()
    // A holiday on the pattern's REST day: it converts nothing (PD-66).
    const created = await world.agent.post('/api/holidays').send({
      calendar_id: world.calendarId,
      date: REST_DAY,
      name_ar: 'عطلة اعتراف P4-FIX-12c',
      block_id: null,
      length_days: 1,
      day_index: 1,
    })
    expectAccepted(created, 'POST /holidays (recognition fixture)')
    const holidayId = (created.body as { id?: string }).id
    expect(typeof holidayId, 'POST /holidays must carry the created id').toBe('string')

    await classifyDepartment(world.departmentA)
    await classifyDepartment(world.departmentB)

    const baseline = await runIdSet()
    const tracesBefore = await traceCount()
    const traceABefore = await traceIdOf(world.recordAOnRestDay)
    const traceBBefore = await traceIdOf(world.recordBOnRestDay)

    const response = await world.agent
      .put(`/api/holidays/${holidayId}/recognition`)
      .send({
        recognitions: [
          {
            commercial_contract_id: world.commercialContractA,
            recognised: true,
            billing_treatment: 'as_holiday',
          },
        ],
      })
    expectAccepted(response, 'PUT /holidays/{id}/recognition')

    const fresh = await runsSince(baseline)
    const recognitionRuns = fresh.filter(
      (run) =>
        run.trigger_kind === 'holiday_change' &&
        run.scope_kind === 'legal_entity' &&
        run.period === PERIOD,
    )
    expect(
      recognitionRuns.length,
      'a client recognition change must open a holiday_change run with scope_kind ' +
        "'legal_entity' (spec §2.9, triggers.ts) — got none",
    ).toBeGreaterThanOrEqual(1)
    const recognitionRun = recognitionRuns.at(-1)
    expect(
      recognitionRun?.record_count,
      'the run’s selection must be exactly the ONE record under that commercial contract’s ' +
        'site on that date — the other client’s record on the same date is outside it',
    ).toBe(1)
    // PD-349 (`operations/classification/day-input.ts:100-110`): a `public_holiday` roster
    // cover IS this phase's recognition evidence, so a `client_holiday_recognition` edit
    // changes no classification input here — it is phase 7's calendar source that will
    // consume the billing-level flag. The run must still be opened (the writer dispatches),
    // but every selected record is unchanged. Do NOT "fix" this by expecting a new trace.
    expect(
      recognitionRun?.unchanged_count,
      'PD-349: the recognition edit reclassifies the affected record(s) with an EQUAL input ' +
        'hash — unchanged_count = record_count',
    ).toBe(recognitionRun?.record_count)
    expect(recognitionRun?.changed_count, 'PD-349: nothing changed').toBe(0)
    expect(
      await traceCount(),
      'PD-349: a recognition edit writes NO new resolution_trace',
    ).toBe(tracesBefore)
    expect(
      await traceIdOf(world.recordAOnRestDay),
      'the recognised commercial contract’s record keeps its trace — no input moved',
    ).toBe(traceABefore)
    expect(
      await traceIdOf(world.recordBOnRestDay),
      'another client’s site on the same date is outside the run entirely',
    ).toBe(traceBBefore)
  })

  it('HOLIDAY/archive · POST /holidays/{id}/archive reverts the conversion, opens the run and refreshes the record', async () => {
    const world = await seedHolidayWorld()
    const created = await world.agent.post('/api/holidays').send({
      calendar_id: world.calendarId,
      date: ENTRY_DATE,
      name_ar: 'عطلة أرشفة P4-FIX-12c',
      block_id: null,
      length_days: 1,
      day_index: 1,
    })
    expectAccepted(created, 'POST /holidays (archive fixture)')
    const holidayId = (created.body as { id?: string }).id
    expect(typeof holidayId, 'POST /holidays must carry the created id').toBe('string')

    await classifyDepartment(world.departmentA)

    const baseline = await runIdSet()
    const traceBefore = await traceIdOf(world.recordA)
    const kindBefore = (await dayRow(world.recordA)).roster_day_kind

    const response = await world.agent.post(`/api/holidays/${holidayId}/archive`)
    expectAccepted(response, 'POST /holidays/{id}/archive')

    const fresh = await runsSince(baseline)
    const archiveRuns = fresh.filter(
      (run) =>
        (run.trigger_kind === 'roster_change' || run.trigger_kind === 'holiday_change') &&
        run.period === PERIOD,
    )
    expect(
      archiveRuns.length,
      `no roster_change/holiday_change classification_run for ${PERIOD} after ` +
        'POST /holidays/{id}/archive — archival reverses the conversion and owes the same ' +
        'trigger (spec §2.9)',
    ).toBeGreaterThanOrEqual(1)
    expect(
      (await dayRow(world.recordA)).roster_day_kind,
      'the reverted day must be reclassified back to a work day',
    ).toBe('work')
    expect(
      (await dayRow(world.recordA)).roster_day_kind,
      'the day must actually have changed (sanity: it was a public holiday)',
    ).not.toBe(kindBefore)
    expect(
      await traceIdOf(world.recordA),
      'the reverted record must carry a NEW resolution_trace',
    ).not.toBe(traceBefore)
  })

  it('AUTHORISATION/create · POST /overtime-authorizations (multipart) covers the record, resolves its queue item and opens one run per month spanned', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: '2026-05-01' }, async () => {
      const world = await seedAuthWorld()
      await classifyContract(world.contractId)

      const before = await dayRow(world.recordId)
      expect(before.unauthorised_overtime_seconds, 'the initial run leaves 5 h unauthorised').toBe(
        5 * HOUR,
      )
      expect(
        await queueItemsFor(world.contractId, ENTRY_DATE),
        'the initial run opens one unauthorised_overtime item',
      ).toHaveLength(1)

      const baseline = await runIdSet()
      const response = await createAuthorisation(world)
      expect(
        response.status,
        `POST /api/overtime-authorizations must succeed — got ${response.status} (${response.text})`,
      ).toBe(201)

      const fresh = await runsSince(baseline)
      const mayRuns = fresh.filter(
        (run) => run.trigger_kind === 'authorisation_change' && run.period === '2026-05',
      )
      expect(
        mayRuns,
        'creating an overtime authorisation over a record with unauthorised overtime must ' +
          'open an authorisation_change run for its May window (spec §2.9, P4-FIX-12c)',
      ).toHaveLength(1)
      expect(mayRuns[0]?.scope_kind, 'department_period maps to scope_kind department').toBe(
        'department',
      )
      expect(mayRuns[0]?.scope_ref, 'the run names the department scope').toBe(world.departmentId)
      expect(mayRuns[0]?.triggered_by, 'the run names the authorising actor').toBe(world.actorId)
      expect(mayRuns[0]?.status, 'the run is complete').toBe('complete')

      const juneRuns = fresh.filter(
        (run) => run.trigger_kind === 'authorisation_change' && run.period === '2026-06',
      )
      expect(
        juneRuns,
        'a window crossing a month boundary opens ONE run PER MONTH spanned (spec §2.9)',
      ).toHaveLength(1)
      expect(juneRuns[0]?.scope_kind).toBe('department')

      const after = await dayRow(world.recordId)
      expect(after.authorised_overtime_seconds, 'the cover authorises the 5 h').toBe(5 * HOUR)
      expect(after.unauthorised_overtime_seconds, 'nothing unauthorised remains').toBe(0)

      const items = await queueItemsFor(world.contractId, ENTRY_DATE)
      expect(items, 'the stale item is not duplicated').toHaveLength(1)
      expect(items[0]?.status, 'the covered item is resolved').toBe('resolved')
      expect(items[0]?.resolution_kind, 'the resolution names the mechanism').toBe(
        'authorisation_attached',
      )
    })
  })

  it('AUTHORISATION/revoke · POST /overtime-authorizations/{id}/revoke opens a second authorisation_change run and moves the split back', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: '2026-05-01' }, async () => {
      const world = await seedAuthWorld()
      await classifyContract(world.contractId)
      const response = await createAuthorisation(world)
      expect(response.status, `the create must succeed — got ${response.status}`).toBe(201)
      const authorisationId = (response.body as { id?: string }).id
      expect(typeof authorisationId, 'the created authorisation carries its id').toBe('string')

      const authorised = await dayRow(world.recordId)
      expect(
        authorised.authorised_overtime_seconds,
        'the create must have opened its authorisation_change run and authorised the 5 h ' +
          'before the revoke can be observed moving them back (P4-FIX-12c)',
      ).toBe(5 * HOUR)

      const baseline = await runIdSet()
      const revoke = await world.agent
        .post(`/api/overtime-authorizations/${authorisationId}/revoke`)
        .send({ reason_code_id: world.reasonCodeId, note: 'إلغاء اختبار P4-FIX-12c' })
      expect(
        revoke.status,
        `POST /overtime-authorizations/{id}/revoke must answer 200 — got ${revoke.status} ` +
          `(${revoke.text})`,
      ).toBe(200)

      const fresh = await runsSince(baseline)
      const revokeRuns = fresh.filter(
        (run) =>
          run.trigger_kind === 'authorisation_change' &&
          run.period === '2026-05' &&
          run.scope_kind === 'department',
      )
      expect(
        revokeRuns,
        'revoking the authorisation must open a SECOND authorisation_change run for its ' +
          'window (spec §2.9, P4-FIX-12c)',
      ).toHaveLength(1)
      expect(revokeRuns[0]?.triggered_by, 'the run names the revoking actor').toBe(world.actorId)

      const after = await dayRow(world.recordId)
      expect(after.authorised_overtime_seconds, 'a revoked cover authorises nothing').toBe(0)
      expect(
        after.unauthorised_overtime_seconds,
        'the split moves back to unauthorised',
      ).toBe(5 * HOUR)
    })
  })

  it('AUTHORISATION/scope-mapping · contract_period and person_period authorisations map to their real run scopes', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: '2026-05-01' }, async () => {
      const world = await seedAuthWorld()
      await classifyContract(world.contractId)

      const baseline = await runIdSet()

      const contractResponse = await createAuthorisation(world, {
        scope_kind: 'contract_period',
        scope_ref: world.contractId,
      })
      expect(contractResponse.status, contractResponse.text).toBe(201)
      const personResponse = await createAuthorisation(world, {
        scope_kind: 'person_period',
        scope_ref: world.personId,
      })
      expect(personResponse.status, personResponse.text).toBe(201)

      const fresh = await runsSince(baseline)
      const contractRun = fresh.find(
        (run) =>
          run.trigger_kind === 'authorisation_change' &&
          run.scope_kind === 'contract' &&
          run.scope_ref === world.contractId &&
          run.period === '2026-05',
      )
      expect(
        contractRun,
        'contract_period must map to scope_kind contract (triggers.ts authorisationSelection)',
      ).toBeDefined()
      const personRun = fresh.find(
        (run) =>
          run.trigger_kind === 'authorisation_change' &&
          run.scope_kind === 'person' &&
          run.scope_ref === world.personId &&
          run.period === '2026-05',
      )
      expect(
        personRun,
        'person_period must map to scope_kind person (triggers.ts authorisationSelection)',
      ).toBeDefined()
    })
  })
})

// ============================================================ the halt world

type HaltWorld = RosterWorld & {
  tiedContractId: string
  safeContractId: string
  tiedPersonId: string
  safePersonId: string
  tieRuleA: string
  tieRuleB: string
}

const TIE_OT_A = 'RULE-P4FIX12C-OT-A'
const TIE_OT_B = 'RULE-P4FIX12C-OT-B'

/**
 * Two contracts on one department, one with a REAL ambiguity (two person-scope `ot_rule`
 * rules at the same priority), the same shape `run-halts.spec.ts` builds. The tie uses the
 * real resolver; nothing is mocked.
 */
async function seedHaltWorld(): Promise<HaltWorld> {
  const staff = await app.asStaff()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const tied = await seedPersonFixture({ n: 1 })
  const safe = await seedPersonFixture({ n: 2 })
  const tiedContract = await seedContractFixture({
    n: 1,
    personId: tied.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const safeContract = await seedContractFixture({
    n: 2,
    personId: safe.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })

  const cover = await seedRosterCoverFixture({
    contractIds: [tiedContract.id, safeContract.id],
    period: PERIOD,
    hours: 8,
  })
  const shifts = await seedShiftTypesFixture()
  const replacement = await seedPatternFixture({
    n: 22,
    id: 'PTRN-P4FIX12C-HALT-REPL',
    code: 'P4FIX12C-HALT-REPL',
    nameAr: 'نمط بديل للتعارض',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: weekdayMonth(PERIOD, { hours: 12, shiftTypeId: shifts.dailyId }),
  })
  await seedAttendanceRecordFixture({
    employmentContractId: tiedContract.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 10 * HOUR,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: safeContract.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 10 * HOUR,
  })

  await seedRuleTemplates()
  const legalEntityTarget = {
    all: [{ attr: 'legal_entity' as const, op: 'eq' as const, value: 'TAJWAL' }],
  }
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4FIX12C-HALT',
    name: 'p4-fix-12c halt by tie',
    rules: [
      {
        id: 'RULE-P4FIX12C-SOURCE',
        kind: 'classification_source',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('classification_source'),
        parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null },
      },
      {
        id: 'RULE-P4FIX12C-MIDNIGHT',
        kind: 'midnight_ph',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('midnight_ph'),
        parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' },
      },
      {
        id: 'RULE-P4FIX12C-OTAUTH',
        kind: 'ot_authorization',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_authorization'),
        parameters: { enabled: true, mode: 'required' },
      },
      {
        id: 'RULE-P4FIX12C-OT-BASE',
        kind: 'ot_rule',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_rule'),
        parameters: {
          enabled: true,
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          basic_hourly: '1.0000',
          premium_flat_hourly: '1.2500',
        },
      },
      {
        id: TIE_OT_A,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'person', op: 'in', value: [tied.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: templateId('ot_rule'),
        parameters: {
          enabled: true,
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          basic_hourly: '2.0000',
          premium_flat_hourly: '2.0000',
        },
      },
      {
        id: TIE_OT_B,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'person', op: 'in', value: [tied.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: templateId('ot_rule'),
        parameters: {
          enabled: true,
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          basic_hourly: '3.0000',
          premium_flat_hourly: '3.0000',
        },
      },
      {
        id: 'RULE-P4FIX12C-REST',
        kind: 'rest_day_multiplier',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: 'RULE-P4FIX12C-PH',
        kind: 'ph_multiplier',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ph_multiplier'),
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: 'RULE-P4FIX12C-QUALIFYING',
        kind: 'qualifying_day',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('qualifying_day'),
        parameters: { enabled: true, rule: 'any_basic_hours' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  return {
    actorId: staff.userAccountId,
    agent: staff.agent,
    departmentId: org.openDepartmentId,
    contractA: tiedContract.id,
    contractB: safeContract.id,
    personA: tied.id,
    personB: safe.id,
    recordA: '',
    recordB: '',
    coverPatternId: cover.patternId,
    replacementPatternId: replacement.id,
    tiedContractId: tiedContract.id,
    safeContractId: safeContract.id,
    tiedPersonId: tied.id,
    safePersonId: safe.id,
    tieRuleA: TIE_OT_A,
    tieRuleB: TIE_OT_B,
  }
}

/** The roster world's shape, minus the rule layer — for the «no active rule set» control. */
async function seedRosterWorldWithoutRuleLayer(): Promise<RosterWorld> {
  const staff = await app.asStaff()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const personA = await seedPersonFixture({ n: 1 })
  const personB = await seedPersonFixture({ n: 2 })
  const contractA = await seedContractFixture({
    n: 1,
    personId: personA.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: personB.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })
  const cover = await seedRosterCoverFixture({
    contractIds: [contractA.id, contractB.id],
    period: PERIOD,
    hours: 8,
  })
  const shifts = await seedShiftTypesFixture()
  const replacement = await seedPatternFixture({
    n: 23,
    id: 'PTRN-P4FIX12C-NORULE',
    code: 'P4FIX12C-NORULE',
    nameAr: 'نمط بلا طبقة قواعد',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: weekdayMonth(PERIOD, { hours: 12, shiftTypeId: shifts.dailyId }),
  })
  const recordA = await seedAttendanceRecordFixture({
    employmentContractId: contractA.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 10 * HOUR,
  })
  const recordB = await seedAttendanceRecordFixture({
    employmentContractId: contractB.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 10 * HOUR,
  })
  return {
    actorId: staff.userAccountId,
    agent: staff.agent,
    departmentId: org.openDepartmentId,
    contractA: contractA.id,
    contractB: contractB.id,
    personA: personA.id,
    personB: personB.id,
    recordA: recordA.id,
    recordB: recordB.id,
    coverPatternId: cover.patternId,
    replacementPatternId: replacement.id,
  }
}

// ============================================================ the holiday world

type HolidayWorld = {
  actorId: string
  agent: Agent
  /** «client A»'s site/department/commercial contract — the affected side. */
  departmentA: string
  /** «client B»'s department — the untouched side, needed only so B has day rows to compare. */
  departmentB: string
  commercialContractA: string
  contractA: string
  contractB: string
  recordA: string
  recordB: string
  recordAOnRestDay: string
  recordBOnRestDay: string
  calendarId: string
}

/**
 * Two CLIENTS, one calendar, one month of coverage each. `commercialContractA` is the one
 * the recognition edit names; contract B is another client's site on the SAME date, so a
 * run that widened beyond the named commercial contract would touch B and be caught.
 */
async function seedHolidayWorld(): Promise<HolidayWorld> {
  const staff = await app.asStaff()
  const orgA = await seedOrgFixture({ n: 1 })
  const orgB = await seedOrgFixture({ n: 2 })
  const lookupsA = await seedLookupsFixture({ commercialContractId: orgA.commercialContractId })
  const lookupsB = await seedLookupsFixture({ commercialContractId: orgB.commercialContractId })
  const personA = await seedPersonFixture({ n: 1 })
  const personB = await seedPersonFixture({ n: 2 })
  const contractA = await seedContractFixture({
    n: 1,
    personId: personA.id,
    siteId: orgA.siteId,
    departmentId: orgA.openDepartmentId,
    jobTitleId: lookupsA.jobTitleIds[0],
    gradeId: lookupsA.gradeIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: personB.id,
    siteId: orgB.siteId,
    departmentId: orgB.openDepartmentId,
    jobTitleId: lookupsB.jobTitleIds[0],
    gradeId: lookupsB.gradeIds[0],
  })

  const shifts = await seedShiftTypesFixture()
  const daysWithRest = (): ReturnType<typeof weekdayMonth> =>
    weekdayMonth(PERIOD, { hours: 8, restDates: [REST_DAY], shiftTypeId: shifts.officeId })
  const patternA = await seedPatternFixture({
    n: 41,
    id: 'PTRN-P4FIX12C-HOL-A',
    code: 'P4FIX12C-HOL-A',
    nameAr: 'نمط عميل أ — عطلة',
    siteId: orgA.siteId,
    departmentId: orgA.openDepartmentId,
    days: daysWithRest(),
  })
  const patternB = await seedPatternFixture({
    n: 42,
    id: 'PTRN-P4FIX12C-HOL-B',
    code: 'P4FIX12C-HOL-B',
    nameAr: 'نمط عميل ب — عطلة',
    siteId: orgB.siteId,
    departmentId: orgB.openDepartmentId,
    days: daysWithRest(),
  })
  await seedAssignmentFixture({
    n: 41,
    employmentContractId: contractA.id,
    rosterPatternId: patternA.id,
    validFrom: `${PERIOD}-01`,
    validTo: null,
  })
  await seedAssignmentFixture({
    n: 42,
    employmentContractId: contractB.id,
    rosterPatternId: patternB.id,
    validFrom: `${PERIOD}-01`,
    validTo: null,
  })

  const recordA = await seedAttendanceRecordFixture({
    employmentContractId: contractA.id,
    departmentId: orgA.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 8 * HOUR,
  })
  const recordB = await seedAttendanceRecordFixture({
    employmentContractId: contractB.id,
    departmentId: orgB.openDepartmentId,
    entryDate: ENTRY_DATE,
    payableSeconds: 8 * HOUR,
  })
  const recordAOnRestDay = await seedAttendanceRecordFixture({
    employmentContractId: contractA.id,
    departmentId: orgA.openDepartmentId,
    entryDate: REST_DAY,
    payableSeconds: 4 * HOUR,
    acceptOutOfRoster: true,
  })
  const recordBOnRestDay = await seedAttendanceRecordFixture({
    employmentContractId: contractB.id,
    departmentId: orgB.openDepartmentId,
    entryDate: REST_DAY,
    payableSeconds: 4 * HOUR,
    acceptOutOfRoster: true,
  })

  const calendar = await seedHolidayFixture({ dates: [] })
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )

  return {
    actorId: staff.userAccountId,
    agent: staff.agent,
    departmentA: orgA.openDepartmentId,
    departmentB: orgB.openDepartmentId,
    commercialContractA: orgA.commercialContractId,
    contractA: contractA.id,
    contractB: contractB.id,
    recordA: recordA.id,
    recordB: recordB.id,
    recordAOnRestDay: recordAOnRestDay.id,
    recordBOnRestDay: recordBOnRestDay.id,
    calendarId: calendar.calendarId,
  }
}

// ======================================================= the authorisation world

type AuthWorld = {
  actorId: string
  agent: Agent
  departmentId: string
  personId: string
  contractId: string
  recordId: string
  reasonCodeId: string
  requesterId: string
}

async function classifyContract(contractId: string): Promise<void> {
  const query: RunClassificationQuery = { scope: 'contract', ref: contractId, period: PERIOD }
  await createClassificationRunner().run(query, CTX)
}

/**
 * One contract, an 8 h roster, a 13 h record (5 h overtime), no authorisation. The initial
 * classification — run inside `withAttendanceSettings` — leaves the overtime wholly
 * unauthorised and opens the `unauthorised_overtime` item.
 */
async function seedAuthWorld(): Promise<AuthWorld> {
  const staff = await app.asStaff()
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
  // deviceSeconds matches payableSeconds (both 13 h, exact under the system default and a
  // multiple of every explicit rounding step): a device_seconds = 0 / payable_seconds != 0 pair is
  // impossible in production — attendance_payable_only_by_layer() (0301) only lets a nonzero
  // payable_seconds through when payable.service.ts's OWN layer set it, and that layer always
  // derives it FROM device_seconds. Left at the old device_seconds = 0 default, PD-563's own
  // repayOpenRecords (this fixture's seedAttendanceRuleLayer() below activates the system set,
  // which now re-pays every OPEN record its window reaches) recomputed payable_seconds from
  // that 0 and silently zeroed the fixture's 5 h of overtime before classification ever ran.
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: ENTRY_DATE,
    deviceSeconds: 13 * HOUR,
    payableSeconds: 13 * HOUR,
  })
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'P4FIX12COT' })
  // R2-006: requested_by now names a real staff user_account (assertCreateReferencesResolve
  // checks it exists) — a second staff account, distinct from the session's own.
  const requester = await seedUser({ id: 'p4-fix-12c-requester' })
  return {
    actorId: staff.userAccountId,
    agent: staff.agent,
    departmentId: org.openDepartmentId,
    personId: person.id,
    contractId: contract.id,
    recordId: record.id,
    reasonCodeId,
    requesterId: requester.id,
  }
}

/** The REAL multipart create its controller documents (PRD-INV-21); `requested_by` ≠ session. */
function createAuthorisation(
  world: AuthWorld,
  overrides: { scope_kind?: 'department_period' | 'contract_period' | 'person_period'; scope_ref?: string } = {},
): Promise<Response> {
  const scopeKind = overrides.scope_kind ?? 'department_period'
  const scopeRef = overrides.scope_ref ?? world.departmentId
  const request = world.agent
    .post('/api/overtime-authorizations')
    .set('Idempotency-Key', `p4-fix-12c-${scopeKind}-${scopeRef}`)
    .field('scope_kind', scopeKind)
    .field('scope_ref', scopeRef)
    .field('department_id', world.departmentId)
    .field('from_date', '2026-05-01')
    .field('to_date', '2026-06-10')
    .field('hours_ceiling', '10.00')
    .field('reason_code_id', world.reasonCodeId)
    .field('requested_by', world.requesterId)
  return request.attach(
    AUTHORIZATION_DOCUMENT_PART,
    Buffer.from('%PDF-1.4 p4-fix-12c authorisation fixture — bytes only'),
    { filename: 'p4-fix-12c.pdf', contentType: 'application/pdf' },
  ) as unknown as Promise<Response>
}
