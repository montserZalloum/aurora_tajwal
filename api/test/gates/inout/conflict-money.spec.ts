import { afterAll, describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  approveAttendanceDaysFixture,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import {
  dayOf,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
} from '../../fixtures/inout/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { collectBlockers } from '../../../src/money/payroll/close/support.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/conflict-money.spec.ts` — PD-673 §15.4 end to end: a real `segment_conflict`
 * HALTS ONE PERSON'S slip inside a payment run that COMPLETES, blocks the close, and releases
 * both on resolution plus a rerun.
 *
 * ## What this file had to become (WS-C3 Delta 1)
 * It used to assert the halt through `readPayrollInputs`, because a payment run REFUSED to start
 * while a conflict was open — the whole department, over one person's ticket. That was not §15.4.
 * The refusal was a defect: `loadDailySheetSnapshots` (the plural loader the approval PREDICATE
 * compares against) had never gained fingerprint v2's `open_segment_conflict_ids` material, so a
 * day holding an open conflict hashed two different ways depending on which loader read it, and
 * PD-656 read that as `changed_after_approval` forever. `fingerprint-loaders.spec.ts` pins the two
 * loaders together; this file now proves the consequence — the run starts.
 *
 * ## The order of events is the product, not a convenience
 *  1. The company approved the day.
 *  2. The device contradicted it (a typed segment, then an overlapping pair).
 *  3. Payroll runs: ONE person's slip halts, everyone else's pays. §15.4 in one assertion pair.
 *  4. The close is blocked until a human decides the contested day.
 *  5. The human decides (C4a's `resolveSegmentConflict`, `keep_approved` with a reason).
 *  6. Payroll reruns, and the day is paid.
 *
 * ## Why the cohort is a control, not a detail
 * The rule is PER PERSON, deliberately against PD-661's run-wide gate. A witness that only
 * asserts "P is halted" passes just as well when the entire run fails — which is the bug this file
 * was rewritten to pin. So a second worker shares the run, and their slip must be `computed`.
 */

const CTX: WriteContext = {
  actorId: 'wsc3-conflict-money',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsc3-conflict-money',
}

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = dayOf(PERIOD, 12)
const DEVICE_SERIAL = 'WSC3-END2END-DEV'
const BADGE = 'WSC3E2E'
/** `ENTRY_DATE` is excluded so the day the conflict is raised on is genuinely EMPTY — a record is
 *  edited, not duplicated, so a fixture-written record there would make the typed write a 409. */
const WORKED_DAYS = [1, 2, 3, 4, 5, 6, 7] as const

type PeriodRow = { id: string; legal_entity_id: string; department_id: string; year_month: string }

let app: TestApp | undefined
let reasonCodeId: string

afterAll(async () => {
  await app?.close()
})

/** Lazy, never in `beforeAll`: booting there makes `seedPayrollMonthFixture` die on
 *  `approval_instance_started_by_fkey` (the boot registers a hook that stamps a literal). */
async function testApp(): Promise<TestApp> {
  app ??= await createTestApp()
  return app
}

/** Classify, then approve. Two passes: the first re-checks the sheet and approves it, but the
 *  snapshot it reads predates the conflict's ids landing on the sheet, so the captured
 *  fingerprint is one generation short; the second captures them. */
async function settle(departmentId: string, personId: string): Promise<void> {
  await createClassificationRunner().run(
    { scope: 'person', ref: personId, period: PERIOD },
    { actorId: 'wsc3-fixture', actorRole: 'system', realm: 'staff', requestId: 'wsc3-settle' },
  )
  await approveAttendanceDaysFixture({ departmentId, yearMonth: PERIOD })
  await approveAttendanceDaysFixture({ departmentId, yearMonth: PERIOD })
}

async function raiseRealConflict(person: {
  personId: string
  contractId: string
  siteId: string
  departmentId: string
}): Promise<string> {
  // PER TEST, never cached across tests: `setup.ts` truncates every table before each TEST, so a
  // cached id would hand the second test a row that no longer exists — and the server answers
  // 422 «reason code is not a live attendance correction reason», which reads as a product defect.
  reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC3E2E' })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: person.siteId })
  await seedIdentifierFixture({
    personId: person.personId,
    kind: 'biotime_id',
    value: BADGE,
    scopeSiteId: person.siteId,
    scopeDeviceSerial: DEVICE_SERIAL,
  })
  const { agent } = await (await testApp()).asStaff()
  const world = { ...person, deviceId: device.id, badge: BADGE, period: PERIOD }

  const typed = await postManualSegment({
    world,
    agent,
    entryDate: ENTRY_DATE,
    inClock: '08:00',
    outClock: '12:00',
    reasonCodeId,
  })
  expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

  // Overlapping but NOT identical: two identical windows can be de-duplicated by the importer's
  // cleaning stage before the arrival path ever sees them, and the witness would then be
  // measuring cleaning rather than the hold.
  const imported = await postDeviceImport(agent, world, [
    { date: ENTRY_DATE, time: '09:00', state: 'Check In', badge: BADGE, serial: DEVICE_SERIAL },
    { date: ENTRY_DATE, time: '13:00', state: 'Check Out', badge: BADGE, serial: DEVICE_SERIAL },
  ])
  expect(imported.status, `the overlapping import must commit — got ${imported.status} (${imported.text})`).toBe(201)

  const conflicts = (await queueItemsForPerson(ownerPool(), person.personId)).filter(
    (item) => item.kind === 'segment_conflict',
  )
  expect(conflicts, 'the arrival path must have opened exactly one conflict, or this proves nothing').toHaveLength(1)
  return conflicts[0]!.id
}

async function slipsOf(runId: string): Promise<Array<{ id: string; person_id: string; status: string; halt_reason: string | null }>> {
  const { rows } = await ownerPool().query<{ id: string; person_id: string; status: string; halt_reason: string | null }>(
    'SELECT id, person_id, status, halt_reason FROM payslip WHERE payroll_run_id = $1',
    [runId],
  )
  return rows
}

describe('PD-673 §15.4 · a conflict halts ONE slip, blocks the close, and releases on resolution + rerun', () => {
  it('runs END TO END: payment run completes, one slip halts, close is blocked, and a rerun after resolution pays', async () => {
    await seedPayrollRuleLayer()

    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
    })
    const control = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
      org: conflicted.org,
      departmentId: conflicted.department.id,
    })

    const conflictId = await raiseRealConflict({
      personId: conflicted.person.id,
      contractId: conflicted.contract.id,
      siteId: conflicted.org.siteId,
      departmentId: conflicted.department.id,
    })

    await settle(conflicted.department.id, conflicted.person.id)

    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })

    // RUN 1 — the run must START. This is the assertion Delta 1 exists for: the conflict halts a
    // person, it does not stop the month.
    const first = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    expect(first.run_id, 'a payment run must start while a segment_conflict is open').toBeTruthy()

    const firstSlips = await slipsOf(first.run_id)
    const conflictedSlip = firstSlips.find((s) => s.person_id === conflicted.person.id)
    const controlSlip = firstSlips.find((s) => s.person_id === control.person.id)

    expect(
      firstSlips.length,
      'both workers must land a payslip in the same run, or the per-person halt is being measured ' +
        'against a run that priced nobody',
    ).toBeGreaterThanOrEqual(2)
    expect(conflictedSlip?.status, 'PD-673 §10 — the open conflict HALTS that person’s slip').toBe('halted')
    expect(conflictedSlip?.halt_reason, 'the halt must name the kind, so T-3 says which queue to clear').toBe('segment_conflict')
    expect(
      controlSlip?.status,
      'the halt is PER PERSON — the control worker must be paid. A whole-run halt would satisfy ' +
        'the line above and fail here, and that is exactly the regression this file pins',
    ).toBe('computed')

    // A halted slip pays nothing — the money claim.
    const haltedLines = await payslipLines(conflictedSlip!.id)
    expect(
      haltedLines.find((line) => line.line_type === 'basic'),
      'a halted slip carries no `basic` line: the contested day is not priced',
    ).toBeUndefined()

    // The close is blocked by the conflict.
    const { rows: periodRows } = await ownerPool().query<PeriodRow>(
      `SELECT id, legal_entity_id, department_id, year_month::text AS year_month
         FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    const periodRow = periodRows[0]!
    const client = await ownerPool().connect()
    let blockersBefore: string[]
    try {
      blockersBefore = (await collectBlockers(client, periodRow)).map((b) => b.queue_item_id)
    } finally {
      client.release()
    }
    expect(
      blockersBefore,
      '§15.4 — an open segment_conflict blocks the department-month close',
    ).toContain(conflictId)

    // RESOLVE through C4a's real route — `POST /api/punches/conflicts/{id}/resolve`,
    // `keep_approved` with a reason. Not a hand-written UPDATE: the release must go through the
    // path a supervisor actually uses, including whatever admissibility and stamps it enforces.
    const { agent } = await (await testApp()).asStaff()
    const resolved = await agent.post(`/api/punches/conflicts/${conflictId}/resolve`).send({
      resolution: 'keep_approved',
      reason_code_id: reasonCodeId,
      note: 'الاعتماد كما هو — التعارض من انطباع خاطئ',
    })
    expect(
      resolved.status,
      `C4a must resolve the conflict — got ${resolved.status} (${resolved.text})`,
    ).toBe(200)

    // The resolution changed the day's content (the conflict ids leave the fingerprint), so the
    // approval is stale AGAIN and the rerun needs the day's re-approval. A release that needed no
    // re-approval would mean the run had never really been gated.
    await settle(conflicted.department.id, conflicted.person.id)

    // RUN 2 — the rerun is the release. Nothing writes to run 1; the next run simply stops seeing
    // an open item, which is why releasing is a rerun and not a repair.
    const second = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const secondSlips = await slipsOf(second.run_id)
    const releasedSlip = secondSlips.find((s) => s.person_id === conflicted.person.id)
    expect(releasedSlip?.status, 'RELEASE — after resolution the rerun must pay the person').toBe('computed')
    expect(releasedSlip?.halt_reason, 'a computed slip carries no halt reason').toBeNull()

    const { rows: releasedLines } = await ownerPool().query<{ line_type: string }>(
      `SELECT line_type FROM payslip_line WHERE payslip_id = $1`,
      [releasedSlip!.id],
    )
    expect(
      releasedLines.some((line) => line.line_type === 'basic'),
      'RELEASE — the rerun must actually PRICE the day, not merely stop halting it. «No halt ' +
        'reason» is not «paid».',
    ).toBe(true)

    // The run-1 slip is NOT retroactively un-halted: releasing is a rerun, not a rewrite.
    const runOne = await slipsOf(first.run_id)
    expect(
      runOne.find((s) => s.person_id === conflicted.person.id)?.status,
      'the ORIGINAL run stays halted — nothing rewrites history',
    ).toBe('halted')

    // And the close is no longer blocked BY THE CONFLICT. Other preconditions of a real close are
    // this fixture's business, not this lane's, so the claim is scoped to the blocker moving.
    const client2 = await ownerPool().connect()
    let blockersAfter: string[]
    try {
      blockersAfter = (await collectBlockers(client2, periodRow)).map((b) => b.queue_item_id)
    } finally {
      client2.release()
    }
    expect(
      blockersAfter,
      'RELEASE — the segment_conflict must be gone from the blocker list once it is resolved',
    ).not.toContain(conflictId)
  })

  it('an override for a segment_conflict is REFUSED at the route, and an approved one still does not unblock the close', async () => {
    await seedPayrollRuleLayer()

    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
    })

    const conflictId = await raiseRealConflict({
      personId: conflicted.person.id,
      contractId: conflicted.contract.id,
      siteId: conflicted.org.siteId,
      departmentId: conflicted.department.id,
    })

    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })
    const { rows: periodRows } = await ownerPool().query<PeriodRow>(
      `SELECT id, legal_entity_id, department_id, year_month::text AS year_month
         FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    const periodRow = periodRows[0]!

    const client = await ownerPool().connect()
    try {
      const before = await collectBlockers(client, periodRow)
      expect(before.map((b) => b.queue_item_id), 'the open conflict must hold the close shut').toContain(conflictId)

      const { agent } = await (await testApp()).asStaff()
      const waived = await agent.post(`/api/payroll/periods/${periodRow.id}/override-blocker`)
        .send({ queue_item_id: conflictId, reason_code_id: null, note: 'تجاوز مبرر' })
      expect(
        waived.status,
        'PD-673 §15.4 — a segment_conflict must not be waivable. The route refuses the request ' +
          'outright and the close stays shut',
      ).toBe(409)

      const after = await collectBlockers(client, periodRow)
      expect(
        after.map((b) => b.queue_item_id),
        'a refused override must leave the close blocked — no `approved` row, no waiver',
      ).toContain(conflictId)

      // THE SECOND WALL, which does not depend on the route being the only way in: a REAL,
      // `approved` override row naming the item must still not unblock the close. If the
      // guarantee lived only in the controller, this row would open the month.
      const waiverReasonId = await seedReasonCode({ domain: 'close_override', code: 'WSC3WAIV' })
      const { rows: approverRows } = await ownerPool().query<{ id: string }>(
        'SELECT id FROM user_account ORDER BY id LIMIT 1',
      )
      await ownerPool().query(
        `INSERT INTO "override"
           (id, subject_ref, computed_value, applied_value, money_effect, note, proposed_by,
            accounting_period_ref, status, reason_code_id, approved_by, approved_at)
         VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, NULL, $5, $6, $7, 'approved', $8, $9, now())`,
        [
          'wsc3-synthetic-waiver',
          JSON.stringify({
            kind: 'accounting_period',
            accounting_period_id: periodRow.id,
            queue_item_id: conflictId,
          }),
          JSON.stringify({ blocks_close: true, queue_item_id: conflictId }),
          JSON.stringify({ blocks_close: false, queue_item_id: conflictId }),
          'waived anyway, by a privileged operator',
          CTX.actorId,
          periodRow.id,
          waiverReasonId,
          approverRows[0]!.id,
        ],
      )

      const afterWaiver = await collectBlockers(client, periodRow)
      expect(
        afterWaiver.map((b) => b.queue_item_id),
        'an APPROVED override must not unblock a segment_conflict either — the guarantee lives in ' +
          'the blocker collection, not only in the route that refuses to write the waiver',
      ).toContain(conflictId)
    } finally {
      client.release()
    }
  })
})
