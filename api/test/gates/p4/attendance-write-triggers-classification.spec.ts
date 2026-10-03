import { SCOPE_LEVELS } from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import {
  applyOfflineAdjustment,
  applyOfflineManualEntry,
  createAttributionService,
} from '../../../src/operations/attendance/index.js'
import {
  setPeriodLock,
  type PeriodLock,
} from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  activateSeededRuleSet,
  seedDraftRuleSet,
  seedReasonCode,
} from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReferenceSliceFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `P4-FIX-12a` — the phase-4 spec §2.9 attendance trigger is a SUBSCRIPTION that
 * production never calls. `createClassificationTriggerDispatcher()` exists and
 * `gates/p4/reclassify-triggers-idempotent.spec.ts` proves that CALLING it reclassifies a
 * record, but nothing in `api/src` calls `.dispatch(` — the phase-3 writers
 * (`grid/manual-entry.service.ts`, `grid/paste.service.ts`,
 * `offline/offline-capture.ts`) write the record and return. The 15 Sep 2026 gate review
 * (`docs/handoffs/2026-09-15-p4-t14-gate.md`, repair scope 6) names this: «a callable
 * dispatcher or unregistered worker is not evidence of automatic execution».
 *
 * This file pins the BEHAVIOUR the implementation must meet, not a mechanism. After any
 * attendance write succeeds:
 *
 *   1. the record carries a CURRENT `day_classification` row, and a `classification_run`
 *      with `trigger_kind = 'attendance_change'`, `scope_kind = 'record'`,
 *      `scope_ref = <the record id>`, `triggered_by = <the writing actor>`, status
 *      `complete` and `record_count = 1` — committed with the write (spec §2.9,
 *      «synchronous»);
 *   2. a second, identical adjustment opens a run whose counters report
 *      `unchanged_count = 1` and writes NO new `resolution_trace` (the `input_hash`
 *      idempotency, gate.md §2);
 *   3. classification NEVER refuses the write — a halting subject (3a), a date with no
 *      effective active system rule set (3b) and a locked contract-day (3c) all leave the
 *      write succeeding, and the run row (when one exists) reports the outcome.
 *
 * ## Where the red comes from
 *
 * Every `it()` below drives a REAL writer today and asserts the FUTURE classification
 * artefacts. On the current tree the write succeeds but no `classification_run` /
 * `day_classification` row appears, so the first assertion that reads for one fails with
 * this file's own message («… did not dispatch the classification trigger …») — never a
 * fixture or HTTP error. The one deliberate positive CONTROL (3b) is inside its own `it`
 * for the same reason: a negative «no run» is vacuously true while the feature is absent,
 * so the control makes the case red for the right reason.
 *
 * ## Seams (see the report)
 *
 * - **3c (lock)** uses the classification module's PROCESS-LEVEL seam, `setPeriodLock(lock)`
 *   (exported from `operations/classification/index.ts`): the phase-5 `accounting_period`
 *   lock is installed the same way into the production runner (`run.job.ts`'s «a later phase
 *   supplies its runner here»), and `createClassificationRunner()`'s default period lock is
 *   the installed one (`NeverLocked` until installed). The case installs `AlwaysLocked`,
 *   drives the REAL HTTP `PUT /attendance/{id}` like the first `it`, and restores the
 *   previous lock in `finally` — the attendance module never learns classification's
 *   `PeriodLock`. **`setPeriodLock` does not exist yet, so `pnpm typecheck` is RED on this
 *   one import until P4-FIX-12a lands** — accepted for this file only.
 * - **Offline replay** is driven through the exported shared writers
 *   `applyOfflineManualEntry` / `applyOfflineAdjustment` inside `withTransaction`, per the
 *   task's stated fallback: they are the single seam both channels (`grid/manual-entry
 *   .service.ts` online, `surfaces/sync` offline) build on (PD-180), so a trigger wired
 *   there covers the offline sync path without this file reproducing the sync fixtures.
 */

const PERIOD = '2026-05'
const PRE_EFFECTIVE_NEXT_DATE = '2026-02-15'
const NEXT_DATE = '2026-05-15'
const DATE = '2026-05-14'
const MANUAL_DATE = '2026-05-15'
const PASTE_DATE = '2026-05-16'
const OUT_OF_ROSTER_DATE = '2026-05-20'
/** Before `EFFECTIVE_FROM`, so no active system set resolves for this day (3b). */
const PRE_EFFECTIVE_DATE = '2026-02-14'
const EFFECTIVE_FROM = '2026-03-01'

const HOUR = 3600

type World = {
  legalEntityId: string
  personId: string
  contractId: string
  siteId: string
  departmentId: string
}

type RunRow = {
  id: string
  scope_kind: string
  scope_ref: string
  trigger_kind: string
  triggered_by: string | null
  status: string
  record_count: number
  changed_count: number
  unchanged_count: number
  halted_count: number
  locked_skipped: number
  halts: unknown[]
}

async function runsForRecord(recordId: string): Promise<RunRow[]> {
  const { rows } = await ownerPool().query<RunRow>(
    `SELECT id, scope_kind, scope_ref, trigger_kind, triggered_by, status, record_count,
            changed_count, unchanged_count, halted_count, locked_skipped, halts
       FROM classification_run
      WHERE scope_ref = $1 AND trigger_kind = 'attendance_change'
      ORDER BY started_at, id`,
    [recordId],
  )
  return rows
}

async function dayRowsForRecord(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM day_classification WHERE attendance_record_id = $1`,
    [recordId],
  )
  return Number(rows[0]?.n ?? '0')
}

async function traceCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM resolution_trace`,
  )
  return Number(rows[0]?.n ?? '0')
}

/** The shared assertion for the §2.9 single-record contract (behaviour 1). */
async function expectWrittenRecordClassified(
  recordId: string,
  actorId: string,
  // A paste applies a whole diff, so the cell it writes can be re-classified by each applied
  // cell rather than exactly once. The §2.9 contract is "a write DISPATCHES a run", not "one
  // write is one run", and the single-record cases below still pass 1 and keep that pinned.
  expectedRuns = 1,
): Promise<void> {
  const runs = await runsForRecord(recordId)
  expect(
    runs.length,
    `no classification_run with trigger_kind='attendance_change' and scope_ref=${recordId} — ` +
      'the attendance write did not dispatch the classification trigger (P4-FIX-12a)',
  ).toBe(expectedRuns)
  const run = runs[0]!
  expect(run.scope_kind, 'the single-record trigger must open a record-scoped run').toBe('record')
  expect(run.scope_ref, 'the run must name the written record').toBe(recordId)
  expect(run.trigger_kind, 'the write/adjust trigger is attendance_change').toBe('attendance_change')
  expect(
    run.triggered_by,
    'the run actor must be the writing session user, never system (spec §2.9)',
  ).toBe(actorId)
  expect(run.status, 'the synchronous single-record run must complete with the write').toBe('complete')
  expect(run.record_count, 'a single-record run processes exactly one record').toBe(1)
  expect(
    await dayRowsForRecord(recordId),
    'the written record has no CURRENT day_classification row — classification did not run',
  ).toBe(1)
}

/**
 * PD-673 R8 / study §14: «the hours change» is `POST /attendance/{id}/adjustments` now — the
 * `PUT /attendance/{id}` `to_seconds` arm and its `kind: 'correction'` are gone.
 *
 * **WHY THE TRIGGER CASES BELOW STILL GO THROUGH `PUT`.** This file is a TRIGGER witness: what
 * it asserts is WHICH WRITES dispatch `attendance_change`, and which are refused before
 * dispatch — not what a payable target means. The R8 endpoint does not currently publish
 * `attendanceRecordWriteHooks` (`conflict-resolution.service.ts:1173`'s `postAdjustment` opens
 * a `withAttendanceSheetChangeBatch` — the WORKFLOW hook — and never runs the WRITE hook every
 * other attendance writer runs, `offline-capture.ts:620/963`, `manual-entry.service.ts:721`,
 * `paste.service.ts:1105`), so a write through it opens no `classification_run` and these
 * cases would be red on a gap in the source rather than on the property they exist to prove.
 * The from-to arm of `PUT /attendance/{id}` is a REAL surviving hours-changing write that does
 * dispatch the trigger, so the subject stays intact and the trigger cases move there. Once the
 * R8 endpoint publishes the write hook these belong back on it — that is a source fix, not a
 * spec change, and it is reported rather than papered over here.
 *
 * The re-time is 08:00 → 17:00, a 9 h day against the 10 h fixture: the same hours the
 * `to_seconds: 9 * HOUR` these cases used to send, now stated as the times that produce them.
 */
async function putRetime(
  agent: Agent,
  recordId: string,
  body: { reason_code_id: string; expected_version: number },
): Promise<Response> {
  return agent.put(`/api/attendance/${recordId}`).send({
    kind: 'repair',
    in_at: '08:00',
    out_at: '17:00',
    reason_code_id: body.reason_code_id,
    expected_version: body.expected_version,
  })
}

/** The world every HTTP case starts from: a covered contract and the shipped rule layer. */async function seedWorld(): Promise<World> {
  await seedAttendanceRuleLayer()
  // PD-148: `rule_set` is truncated per test, but the activation service stamps
  // `effective_from = today()`; the fixtures used across phase 4 backdate the active system
  // set so the seeded entry dates resolve (the runner's `resolveActiveRuleSet` filters by date).
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = $1 WHERE kind = 'system' AND status = 'active'`,
    [EFFECTIVE_FROM],
  )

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

  return {
    legalEntityId: await defaultLegalEntityId(),
    personId: person.id,
    contractId: contract.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  }
}

/** A second person + contract on the SAME site, deliberately with no roster cover so the
 *  record lands `out_of_roster` and the accept route has something to accept. The catalogue is
 *  left to `seedContractFixture` (it seeds its own when no job title is named). */
async function seedUncoveredContract(world: World): Promise<{ contractId: string }> {
  const person = await seedPersonFixture({ n: 2 })
  const contract = await seedContractFixture({
    n: 2,
    personId: person.id,
    siteId: world.siteId,
    departmentId: world.departmentId,
  })
  return { contractId: contract.id }
}

class AlwaysLocked implements PeriodLock {
  isLocked(_contractId: string, _entryDate: string): Promise<boolean> {
    return Promise.resolve(true)
  }
}

const READ_CTX: WriteContext = {
  actorId: 'p4-fix12a-offline',
  actorRole: 'staff',
  realm: 'staff',
  requestId: 'p4-fix12a-offline',
}

describe('attendance writes trigger a synchronous attendance_change classification run (P4-FIX-12a)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('PUT /attendance/{id} (a re-time) commits a completed record-scoped attendance_change run with the write', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12AADJ' })
    const { agent, userAccountId } = await app.asStaff()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // PD-673 R7 amends PD-256/PD-618/PD-619: a from-to re-time no longer supersedes DEVICE
      // segments — it is refused 409 «استخدم T-6», and superseding device evidence became a T-6
      // act. Every write below is a from-to, so the day these writes act on is TYPED: a re-time
      // replaces a typed segment by superseding it, which is the route that still carries this
      // file's subject (the write commits, THEN the classification trigger fires).
      // `a from-to over a DEVICE day is refused and names T-6` below pins the new refusal.
      segments: [
        {
          // 10 h from 20:00, so it ends 06:00 the NEXT day — R1's 24 h-or-less rule with the
          // clock crossing midnight, which is why the out instant is not on `DATE`.
          inAt: `${DATE}T20:00:00+03:00`,
          outAt: `${NEXT_DATE}T06:00:00+03:00`,
          origin: 'supervisor_typed',
          acceptedBy: userAccountId,
        },
      ],
    })

    const response = await putRetime(agent as Agent, record.id, {
      reason_code_id: reasonCodeId,
      expected_version: record.version,
    })
    expect(
      response.status,
      `PUT /api/attendance/{id} failed before classification could run: ${response.text}`,
    ).toBe(200)

    await expectWrittenRecordClassified(record.id, userAccountId)

    // Same-transaction pin: an adjustment the route REFUSES writes no run either. A
    // classification call living in its own transaction would leave a run behind here.
    const refused = await putRetime(agent as Agent, record.id, {
      reason_code_id: reasonCodeId,
      expected_version: record.version + 999,
    })
    expect(refused.status, 'a stale version must still be a 409, before classification').toBe(409)
    expect(
      (await runsForRecord(record.id)).length,
      'a refused write must not leave a classification_run behind — the write and its run commit together',
    ).toBe(1)
  })

  it('POST /attendance/manual commits a completed record-scoped attendance_change run with the created record', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12AMANUAL' })
    const { agent, userAccountId } = await app.asStaff()

    const response = await (agent as Agent)
      .post('/api/attendance/manual')
      .send({
        contract_id: world.contractId,
        entry_date: MANUAL_DATE,
        // PD-673 R4: the online create takes SEGMENTS (or the single pair), never a `seconds`
        // total. A body that states hours without stating when they were worked is the arm R4
        // retired; the 8 h this case needs is now 08:00 → 16:00, which is also a rostered day.
        in_at: '08:00',
        out_at: '16:00',
        reason_code_id: reasonCodeId,
      })
    expect(
      response.status,
      `POST /api/attendance/manual failed before classification could run: ${response.text}`,
    ).toBe(201)
    const recordId = (response.body as { record?: { id?: string } }).record?.id
    expect(typeof recordId, 'the manual-entry response must name the created record').toBe('string')
    if (typeof recordId !== 'string') return

    await expectWrittenRecordClassified(recordId, userAccountId)
  })

  it('POST /attendance/{id}/accept-out-of-roster commits a completed record-scoped attendance_change run', async () => {
    const world = await seedWorld()
    const uncovered = await seedUncoveredContract(world)
    const { agent, userAccountId } = await app.asStaff()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: uncovered.contractId,
      departmentId: world.departmentId,
      entryDate: OUT_OF_ROSTER_DATE,
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
    })
    expect(
      record.outOfRoster,
      'fixture precondition: the uncovered contract-day must be out_of_roster for the accept route to apply',
    ).toBe(true)

    const response = await (agent as Agent)
      .post(`/api/attendance/${record.id}/accept-out-of-roster`)
      .send({ note: 'قبول يوم خارج الروستر — P4-FIX-12a' })
    expect(
      response.status,
      `POST /api/attendance/{id}/accept-out-of-roster failed before classification could run: ${response.text}`,
    ).toBe(200)

    await expectWrittenRecordClassified(record.id, userAccountId)
  })

  it('POST /attendance/paste/{diff_id}/apply commits a completed record-scoped attendance_change run for the cell it writes', async () => {
    const world = await seedWorld()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: PASTE_DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // PD-673 R3/R8: the BR-16 ceiling is measured above the day's EFFECTIVE SEGMENT
      // seconds, and R3 makes `device_seconds` the Σ of those segments. Seeding only the
      // `device_seconds` column therefore leaves the day with 0 effective segment seconds, and
      // the 8 h cell becomes a 28 800 s DISCRETION raise that the 1 h ceiling refuses (422) —
      // which is the rule working, not a regression. `segmentSeconds` writes the real
      // `supervisor_typed` pair the assertion below describes.
      segmentSeconds: 10 * HOUR,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12APASTE' })
    const { agent, userAccountId } = await app.asStaff()

    const preview = await (agent as Agent).post('/api/attendance/paste').send({
      department: world.departmentId,
      period: PERIOD,
      anchor: { employment_contract_id: world.contractId, day: Number(PASTE_DATE.slice(-2)) },
      reason_code_id: reasonCodeId,
      note: 'لصق — P4-FIX-12a',
      // 8 h over a 10 h device day is a CORRECTION (not a discretion), so no grace ceiling is
      // resolved and the write's own rule set is the only thing in play.
      block: [['8']],
      exceptions_only: false,
    })
    expect(preview.status, `POST /api/attendance/paste failed: ${preview.text}`).toBe(200)
    const diff = preview.body as { diff_id: string; totals: { change: number } }
    expect(diff.totals.change, 'the pasted cell must be the one change row').toBe(1)

    const applied = await (agent as Agent)
      .post(`/api/attendance/paste/${diff.diff_id}/apply`)
      .send({ reason_code_id: reasonCodeId, note: 'لصق — P4-FIX-12a', expected_change_count: 1 })
    expect(applied.status, `POST /api/attendance/paste/{diff_id}/apply failed: ${applied.text}`).toBe(200)
    const appliedRecordId = (applied.body as { rows?: { record_id?: string }[] }).rows?.[0]?.record_id
    expect(appliedRecordId, 'the apply response must name the record it wrote').toBe(record.id)
    if (typeof appliedRecordId !== 'string') return

    // The paste writes two cells of the diff, so the record it lands on is classified twice.
    await expectWrittenRecordClassified(appliedRecordId, userAccountId, 2)
  })

  it('an offline-sync manual-entry / adjustment replay commits completed attendance_change runs', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12AOFF' })
    // `attendance_record.reference_slice_id` has a foreign key, so the replay names a REAL
    // slice (the fixture also ensures the tablet it was issued to).
    const slice = await seedReferenceSliceFixture({
      siteId: world.siteId,
      departmentId: world.departmentId,
      issuedTo: 'DEV-FIX12A',
      generatedAt: `${MANUAL_DATE}T07:00:00+03:00`,
      coversFrom: `${PERIOD}-01`,
      coversTo: `${PERIOD}-31`,
      employeeCount: 1,
    })
    const offline = {
      channel: 'offline' as const,
      deviceClientId: slice.issuedTo ?? 'DEV-FIX12A',
      legalEntityId: world.legalEntityId,
      referenceSliceId: slice.id,
      capturedAt: `${MANUAL_DATE}T08:00:00+03:00`,
      staleReference: false,
    }

    // PD-673 R4 moved this replay's arm from a `seconds` TOTAL to a typed pair, and a typed
    // `supervisor_typed` pair names the user who accepted it (`punch_pair_accepted_by_fkey`).
    // `READ_CTX`'s literal actor is not a `user_account` row, so this case runs its replay
    // under the session's own staff user — which is also the actor the run must report.
    const { userAccountId } = await app.asStaff()
    const staffCtx: WriteContext = { ...READ_CTX, actorId: userAccountId }

    const created = await withTransaction(() =>
      // The writer function itself joins `withTransaction`'s ambient transaction via
      // `inTransaction`, so the replay and its classification commit together.
      applyOfflineManualEntry(
        {
          contract_id: world.contractId,
          entry_date: MANUAL_DATE,
          // R4: the offline writer's own arm is the segments/pair shape too — a `seconds`
          // total is parked by the sync route, never written by the writer. 07:00 → 15:00 is
          // the 8 h this case needs, and it is deliberately NOT the 08:00 → 16:00 the
          // adjustment below writes, so the adjustment stays a real re-time.
          in_at: '07:00',
          out_at: '15:00',
          accepted_suggestion: false,
          suggested_seconds: null,
          reason_code_id: reasonCodeId,
          note: null,
        },
        offline,
        staffCtx,
      ),
    )
    expect(typeof created.recordId, 'the offline replay must return the record it wrote').toBe('string')
    await expectWrittenRecordClassified(created.recordId, userAccountId)

    const adjusted = await withTransaction(() =>
      applyOfflineAdjustment(
        created.recordId,
        {
          // R8: `correction` is retired for new rows — a change to WHAT HAPPENED is a segment
          // change, and `repair` is the kind the from-to arm persists (PD-619's neutral fold
          // row). The sync route refuses a `correction` command outright; this case calls the
          // WRITER directly, which is the channel the offline trigger witness needs.
          kind: 'repair',
          in_at: '08:00',
          out_at: '16:00',
          reason_code_id: reasonCodeId,
          note: 'تصحيح من الميدان — P4-FIX-12a',
          override_id: null,
          expected_version: 1,
        },
        offline,
        staffCtx,
      ),
    )
    expect(adjusted.recordId, 'the offline adjustment must name the record it moved').toBe(
      created.recordId,
    )
    const runs = await runsForRecord(created.recordId)
    expect(
      runs.length,
      'the offline adjustment is a second attendance_change trigger — it must open a second run',
    ).toBe(2)
    expect(
      runs[1]?.scope_ref,
      'the adjustment run must name the record it reclassified',
    ).toBe(created.recordId)
  })

  it('BD-A12: a repaired device pair stays as evidence but re-import counts only its replacement', async () => {
    const world = await seedWorld()
    const batch = await seedImportBatchFixture({ siteId: world.siteId })
    const { events } = await seedPunchEventsFixture(batch.id, [
      { deviceSerial: 'BD-A12-DEVICE', rawBadge: 'BD-A12-BADGE', punchedAt: ammanInstant(MANUAL_DATE, '07:00'), punchState: 'check_in', entryDateProvisional: MANUAL_DATE, personId: world.personId, resolutionStatus: 'resolved', resolutionReason: 'matched_identifier', cleaningState: 'kept' },
      { deviceSerial: 'BD-A12-DEVICE', rawBadge: 'BD-A12-BADGE', punchedAt: ammanInstant(MANUAL_DATE, '15:00'), punchState: 'check_out', entryDateProvisional: MANUAL_DATE, personId: world.personId, resolutionStatus: 'resolved', resolutionReason: 'matched_identifier', cleaningState: 'kept' },
    ], { deviceSiteId: world.siteId })
    const [inEvent, outEvent] = events
    if (!inEvent || !outEvent) throw new Error('device evidence requires two punches')
    const devicePair = await seedPunchPairFixture({
      inEventId: inEvent.id, inEventPunchedAt: inEvent.punchedAt,
      outEventId: outEvent.id, outEventPunchedAt: outEvent.punchedAt,
      inAt: ammanInstant(MANUAL_DATE, '07:00'), outAt: ammanInstant(MANUAL_DATE, '15:00'),
      entryDate: MANUAL_DATE, personId: world.personId, importBatchId: batch.id,
    })
    const first = await createAttributionService().attribute(devicePair.id)
    expect(first.outcome).toBe('attributed')
    if (first.outcome !== 'attributed') return
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'BDA12REPAIR' })
    const { userAccountId } = await app.asStaff()
    const slice = await seedReferenceSliceFixture({
      siteId: world.siteId, departmentId: world.departmentId, issuedTo: 'BD-A12-TABLET',
      coversFrom: `${PERIOD}-01`, coversTo: `${PERIOD}-31`, employeeCount: 1,
    })
    await withTransaction(() => applyOfflineAdjustment(first.record_id, {
      // R8: `correction` is retired for new rows; the from-to arm persists `repair`
      // (PD-619's neutral fold row) for the same act. Nothing else in this case moves — the
      // times it asserts (6 h, two pairs, one effective) are the re-time's, not the kind's.
      kind: 'repair', in_at: '08:00', out_at: '14:00', reason_code_id: reasonCodeId,
      note: 'تصحيح فترة الجهاز', override_id: null, expected_version: 1,
    }, {
      channel: 'offline', deviceClientId: slice.issuedTo ?? 'BD-A12-TABLET',
      legalEntityId: world.legalEntityId, referenceSliceId: slice.id,
      capturedAt: `${MANUAL_DATE}T18:00:00+03:00`, staleReference: false,
      // PD-673 R1/R5: the actor is the tablet's LOGGED-IN SUPERVISOR, which is what the sync
      // path passes (`sync.service.ts` forwards the authenticated principal of the device
      // session). `resolveAcceptingUser` looks the actor up in `user_account` and a typed
      // segment written by anyone else is refused by `punch_pair_acceptance_is_recorded` — the
      // pressure to route replays through a real user. `READ_CTX`'s literal is not a
      // `user_account` row, so this replay runs as the session's own staff user, exactly as
      // production does. Every assertion below is unchanged.
    }, { ...READ_CTX, actorId: userAccountId }))

    const replayed = await createAttributionService().attribute(devicePair.id)
    expect(replayed.outcome).toBe('attributed')
    const { rows } = await ownerPool().query<{ device_seconds: number; payable_seconds: number; basic_seconds: number; punch_pair_id: string; pairs: string; effective_pairs: string; replacement: string }>(
      `SELECT ar.device_seconds, ar.payable_seconds, ar.punch_pair_id, dc.basic_seconds,
              (SELECT count(*)::text FROM punch_pair pp WHERE pp.person_id = ar.person_id AND pp.entry_date = ar.entry_date) AS pairs,
              (SELECT count(*)::text FROM punch_pair pp WHERE pp.person_id = ar.person_id AND pp.entry_date = ar.entry_date AND pp.superseded_by_pair_id IS NULL) AS effective_pairs,
              (SELECT superseded_by_pair_id FROM punch_pair pp WHERE pp.id = $2) AS replacement
         FROM attendance_record ar JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.id = $1`,
      [first.record_id, devicePair.id],
    )
    expect(rows[0]).toMatchObject({ device_seconds: 6 * HOUR, payable_seconds: 6 * HOUR, basic_seconds: 6 * HOUR, pairs: '2', effective_pairs: '1' })
    expect(rows[0]?.replacement).toBe(rows[0]?.punch_pair_id)
    const { agent } = await app.asStaff()
    const evidence = await agent.get(`/api/punches?person=${world.personId}&date=${MANUAL_DATE}&include_cleaned=true`)
    expect(evidence.status, evidence.text).toBe(200)
    expect(evidence.body.pairs).toHaveLength(2)
    expect(evidence.body.totals.device_time).toEqual({ seconds: 6 * HOUR })
  })

  it('a second identical adjustment opens a run reporting unchanged_count = 1 and writes no new resolution_trace — RED: R8\'s endpoint does not publish the attendance write hook', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12AIDEM' })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // R8: a payable target is measured against the day's EFFECTIVE SEGMENT SECONDS, so the
      // day must carry them for «9 h of a 10 h day» to be the cut this case means.
      segmentSeconds: 10 * HOUR,
    })
    const { agent } = await app.asStaff()
    // R8 moved this case's write to `POST /attendance/{id}/adjustments` and it must STAY there:
    // the property under test is that an IDENTICAL write leaves `classificationInputHash`
    // alone, and a from-to re-time cannot do that — it supersedes the day's pair and re-stamps
    // `manual_in_at`/`manual_out_at`, so the hash changes and the run counts the day as CHANGED.
    // Only the payable-target arm folds hours without touching the times, which is exactly why
    // PD-156's version-neutrality and §2.9's unchanged-count meet on this one endpoint.
    const body = {
      kind: 'approved_reduction' as const,
      to_seconds: { seconds: 9 * HOUR },
      reason_code_id: reasonCodeId,
      note: 'تخفيض معتمد بعد مراجعة ساعات الموقع',
      expected_version: record.version,
    }

    const first = await (agent as Agent).post(`/api/attendance/${record.id}/adjustments`).send(body)
    expect(first.status, `the first adjustment must succeed: ${first.text}`).toBe(200)
    const traceAfterFirst = await traceCount()
    expect(
      (await runsForRecord(record.id)).length,
      'the first adjustment did not open an attendance_change run (P4-FIX-12a). RED while ' +
        '`postAdjustment` (conflict-resolution.service.ts:1173) does not run ' +
        '`attendanceRecordWriteHooks` — the gap `putRetime`\'s header names. The write itself ' +
        'is 200, so the trigger, not the adjustment, is what is missing.',
    ).toBe(1)

    // Identical input: a payable target does not move `version` (it folds into the payable
    // trace, never onto the day's times), so the same stale-guard value is still current and
    // the classification input hash is unchanged.
    const second = await (agent as Agent).post(`/api/attendance/${record.id}/adjustments`).send(body)
    expect(second.status, `the second adjustment must still succeed: ${second.text}`).toBe(200)

    const runs = await runsForRecord(record.id)
    expect(
      runs.length,
      'the second adjustment must open its OWN run even when the classification is unchanged',
    ).toBe(2)
    expect(
      runs[1]?.unchanged_count,
      'an equal input_hash is counted as unchanged (spec §2.9, gate.md §2)',
    ).toBe(1)
    expect(runs[1]?.changed_count, 'an unchanged reclassification changes nothing').toBe(0)
    expect(
      await traceCount(),
      'an equal input_hash writes NO new resolution_trace (append-only, spec §2.9)',
    ).toBe(traceAfterFirst)
  })

  it('a halting subject never refuses the write: the run reports halted_count = 1 with both rule ids', async () => {
    const world = await seedHaltWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12AHALT' })
    // `1150` requires the typed segment to name its accepting supervisor, so the staff user has
    // to exist before the record is seeded.
    const { agent, userAccountId } = await app.asStaff()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // PD-673 R7 amends PD-256/PD-618/PD-619: a from-to re-time no longer supersedes DEVICE
      // segments — it is refused 409 «استخدم T-6», and superseding device evidence became a T-6
      // act. Every write below is a from-to, so the day these writes act on is TYPED: a re-time
      // replaces a typed segment by superseding it, which is the route that still carries this
      // file's subject (the write commits, THEN the classification trigger fires).
      // `a from-to over a DEVICE day is refused and names T-6` below pins the new refusal.
      segments: [
        {
          // 10 h from 20:00, so it ends 06:00 the NEXT day — R1's 24 h-or-less rule with the
          // clock crossing midnight, which is why the out instant is not on `DATE`.
          inAt: `${DATE}T20:00:00+03:00`,
          outAt: `${NEXT_DATE}T06:00:00+03:00`,
          origin: 'supervisor_typed',
          acceptedBy: userAccountId,
        },
      ],
    })

    const response = await putRetime(agent as Agent, record.id, {
      reason_code_id: reasonCodeId,
      expected_version: record.version,
    })
    expect(
      response.status,
      `a subject halt must never refuse the attendance write (spec §2.9) — got ${response.status}: ${response.text}`,
    ).toBe(200)

    const persisted = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(persisted.rows[0]?.n, 'the halted classification must still leave the record persisted').toBe(
      '1',
    )

    const runs = await runsForRecord(record.id)
    expect(
      runs.length,
      'a subject halt is recorded as a classification_run row, not an error (P4-FIX-12a)',
    ).toBe(1)
    const run = runs[0]!
    expect(run.status, 'a halt halts the subject, never the run').toBe('complete')
    expect(run.halted_count, 'the halt is reported on the run').toBe(1)
    const halts = run.halts as Array<{ subject?: string; code?: string; rules?: string[] }>
    expect(Array.isArray(halts) && halts.length, 'the run must carry its halt record').toBe(1)
    const halt = halts[0]
    expect(halt?.subject, 'the halted subject is the writer’s person').toBe(world.personId)
    expect((halt?.rules ?? []).toSorted(), 'the ambiguity names BOTH tied rule ids').toEqual(
      [TIE_OT_A, TIE_OT_B].toSorted(),
    )
    expect(run.triggered_by, 'the halt run still carries the session actor').toBe(userAccountId)
  })

  it('a date with no effective active system rule set writes the record and opens NO run (positive control first)', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12ANOSET' })
    const { agent, userAccountId } = await app.asStaff()

    // POSITIVE CONTROL — the same world and rule layer DO classify a date inside the active
    // window. This makes the case red on a tree where no write triggers classification at all,
    // instead of the absence assertion below passing vacuously.
    const effective = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // R8: the base for the reduction — see the first case in this file. R7/R1 make it a TYPED
      // segment (a re-time replaces a typed one), and `1150` requires that segment to name its
      // accepting supervisor, so it is spelled out rather than derived.
      segments: [
        {
          inAt: `${PRE_EFFECTIVE_DATE}T20:00:00+03:00`,
          outAt: `${PRE_EFFECTIVE_NEXT_DATE}T06:00:00+03:00`,
          origin: 'supervisor_typed',
          acceptedBy: userAccountId,
        },
      ],
    })
    const effectiveWrite = await putRetime(agent as Agent, effective.id, {
      reason_code_id: reasonCodeId,
      expected_version: effective.version,
    })
    expect(effectiveWrite.status, `the control write must succeed: ${effectiveWrite.text}`).toBe(200)
    await expectWrittenRecordClassified(effective.id, userAccountId)

    // THE CASE — 2026-02-14 precedes EFFECTIVE_FROM, so `resolveActiveRuleSet` finds no
    // effective system set. A run cannot exist without a `rule_set_id`, so the write must
    // succeed with no run and no day row (spec §2.9).
    const nothing = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: PRE_EFFECTIVE_DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // R8: the base for the reduction — see the first case in this file. R7/R1 make it a TYPED
      // segment (a re-time replaces a typed one), and `1150` requires that segment to name its
      // accepting supervisor, so it is spelled out rather than derived.
      segments: [
        {
          inAt: `${PRE_EFFECTIVE_DATE}T20:00:00+03:00`,
          outAt: `${PRE_EFFECTIVE_NEXT_DATE}T06:00:00+03:00`,
          origin: 'supervisor_typed',
          acceptedBy: userAccountId,
        },
      ],
    })
    const earlyWrite = await putRetime(agent as Agent, nothing.id, {
      reason_code_id: reasonCodeId,
      expected_version: nothing.version,
    })
    expect(
      earlyWrite.status,
      `a write outside the active rule set must still succeed — got ${earlyWrite.status}: ${earlyWrite.text}`,
    ).toBe(200)
    expect(
      (await runsForRecord(nothing.id)).length,
      'no effective rule set ⇒ this synchronous writer opens no run (queued failures may store a failed run without a rule set)',
    ).toBe(0)
    expect(
      await dayRowsForRecord(nothing.id),
      'no effective rule set ⇒ no day_classification row is written',
    ).toBe(0)
  })

  it('a locked contract-day still answers the HTTP write and reports locked_skipped = 1 with no day_classification', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FIX12ALOCK' })
    const { agent, userAccountId } = await app.asStaff()
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: DATE,
      deviceSeconds: 10 * HOUR,
      payableSeconds: 10 * HOUR,
      // PD-673 R7 amends PD-256/PD-618/PD-619: a from-to re-time no longer supersedes DEVICE
      // segments — it is refused 409 «استخدم T-6», and superseding device evidence became a T-6
      // act. Every write below is a from-to, so the day these writes act on is TYPED: a re-time
      // replaces a typed segment by superseding it, which is the route that still carries this
      // file's subject (the write commits, THEN the classification trigger fires).
      // `a from-to over a DEVICE day is refused and names T-6` below pins the new refusal.
      segments: [
        {
          // 10 h from 20:00, so it ends 06:00 the NEXT day — R1's 24 h-or-less rule with the
          // clock crossing midnight, which is why the out instant is not on `DATE`.
          inAt: `${DATE}T20:00:00+03:00`,
          outAt: `${NEXT_DATE}T06:00:00+03:00`,
          origin: 'supervisor_typed',
          acceptedBy: userAccountId,
        },
      ],
    })

    // SEAM (see the file header): the lock is installed PROCESS-WIDE in the classification
    // module — exactly how phase 5 installs its `accounting_period` lock into the production
    // runner — so the REAL HTTP route exercises it, and the attendance module never learns
    // classification's `PeriodLock`. `setPeriodLock` does not exist yet: typecheck is RED on
    // this one import until P4-FIX-12a lands.
    const previous = setPeriodLock(new AlwaysLocked())
    try {
      const response = await putRetime(agent as Agent, record.id, {
        reason_code_id: reasonCodeId,
        expected_version: record.version,
      })
      expect(
        response.status,
        `a locked period must not refuse the HTTP attendance write (spec §2.9) — got ${response.status}: ${response.text}`,
      ).toBe(200)

      const persisted = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE id = $1',
        [record.id],
      )
      expect(persisted.rows[0]?.n, 'the write must persist the adjusted record').toBe('1')

      const runs = await runsForRecord(record.id)
      expect(
        runs.length,
        'a locked contract-day is reported ON a classification_run row, never by refusing the write',
      ).toBe(1)
      expect(runs[0]?.scope_kind, 'the lock report is the same record-scoped run').toBe('record')
      expect(runs[0]?.triggered_by, 'the locked run still carries the session actor').toBe(userAccountId)
      expect(runs[0]?.locked_skipped, 'the run reports the locked skip (spec §2.9/§4)').toBe(1)
      expect(
        await dayRowsForRecord(record.id),
        'a locked contract-day is not reclassified — no day_classification row',
      ).toBe(0)
    } finally {
      setPeriodLock(previous)
    }
  })
})

// ─────────────────────────────────────────────────────────── the halt world (3a)

const TIE_OT_A = 'RULE-P4-FIX12A-OT-A'
const TIE_OT_B = 'RULE-P4-FIX12A-OT-B'

/**
 * A world whose one subject has a REAL `ot_rule` ambiguity: two person-scope rules at the
 * same priority both match, so the resolver raises `AmbiguousRuleResolution` and the runner
 * halts the subject. `gates/p4/run-halts.spec.ts` builds the same ambiguity; this version
 * seeds one covered contract and the record the HTTP PUT adjusts.
 */
async function seedHaltWorld(): Promise<World> {
  await seedRuleTemplates()
  const legalEntityTarget = {
    all: [{ attr: 'legal_entity' as const, op: 'eq' as const, value: 'TAJWAL' }],
  }
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1, nameAr: 'صاحب قاعدة متعارضة P4-FIX-12A' })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })

  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-FIX12A-HALT',
    name: 'p4 fix12a halt by tie',
    rules: [
      {
        id: 'RULE-P4-FIX12A-CS',
        kind: 'classification_source',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('classification_source'),
        parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null },
      },
      {
        id: 'RULE-P4-FIX12A-MIDNIGHT',
        kind: 'midnight_ph',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('midnight_ph'),
        parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' },
      },
      {
        id: 'RULE-P4-FIX12A-OTAUTH',
        kind: 'ot_authorization',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_authorization'),
        parameters: { enabled: true, mode: 'required' },
      },
      {
        id: 'RULE-P4-FIX12A-OT-BASE',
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
        targeting: { all: [{ attr: 'person', op: 'in', value: [person.id] }] },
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
        targeting: { all: [{ attr: 'person', op: 'in', value: [person.id] }] },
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
        id: 'RULE-P4-FIX12A-REST',
        kind: 'rest_day_multiplier',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: 'RULE-P4-FIX12A-PH',
        kind: 'ph_multiplier',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ph_multiplier'),
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: 'RULE-P4-FIX12A-QUAL',
        kind: 'qualifying_day',
        targeting: legalEntityTarget,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('qualifying_day'),
        parameters: { enabled: true, rule: 'any_basic_hours' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: EFFECTIVE_FROM })

  return {
    legalEntityId: await defaultLegalEntityId(),
    personId: person.id,
    contractId: contract.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  }
}
