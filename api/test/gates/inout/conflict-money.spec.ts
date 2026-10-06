import { afterAll, describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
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
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { collectBlockers } from '../../../src/money/payroll/close/support.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { prepareAttendanceForApprovalFixture } from '../../workflow/approval-routing/fixtures.js'
import { seedLegacyCompletedApproval } from '../../fixtures/approval/legacy-approved.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'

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
 *  1. The typed segment and overlapping device pair create a real conflict on an open day.
 *  2. The ready neighboring sheets complete through the approval engine.
 *  3. OwnerPool seeds that conflicted day as a pre-gate legacy approval for downstream defence.
 *  4. Payroll runs: ONE person's slip halts, everyone else's pays. §15.4 in one assertion pair.
 *  5. T-7 refuses a post-final change; the conflict continues to hold money and the close.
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

describe('PD-673 §15.4 · a legacy approved conflict halts ONE slip and blocks the close', () => {
  it('keeps the downstream hold and refuses post-final conflict resolution', async () => {
    await seedPayrollRuleLayer()

    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
      approvalState: 'unsigned',
    })
    const control = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
      approvalState: 'unsigned',
      org: conflicted.org,
      departmentId: conflicted.department.id,
    })

    const conflictId = await raiseRealConflict({
      personId: conflicted.person.id,
      contractId: conflicted.contract.id,
      siteId: conflicted.org.siteId,
      departmentId: conflicted.department.id,
    })
    await prepareAttendanceForApprovalFixture({
      contractIds: [conflicted.contract.id],
      periods: [PERIOD],
      legalEntityId: conflicted.org.legalEntityId,
    })
    await seedChainFixture({
      n: 991_154,
      scopeKind: 'client',
      scopeRef: conflicted.org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })
    // Sign ready neighboring days through the engine. The conflict day cannot pass today's
    // readiness gate, so model only its pre-gate approval with the owner-pool legacy helper.
    await completeDepartmentDaysFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
      unsignedDates: [ENTRY_DATE],
      materializeMissingAttendance: false,
    })
    const { rows: legacySheets } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
      [conflicted.department.id, ENTRY_DATE],
    )
    const legacySheetId = legacySheets[0]?.id
    if (!legacySheetId) throw new Error(`legacy conflict witness has no daily sheet for ${ENTRY_DATE}`)
    // The route below must see a real punch_pair; owner-seeding a fake pair id would return 404
    // before it could prove the client-final immutability guard.
    await seedLegacyCompletedApproval(legacySheetId)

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

    // Client-final attendance is immutable. The live T-7 path must refuse a legacy conflict
    // resolution after approval; the unresolved item continues to hold money and the close.
    const { agent } = await (await testApp()).asStaff()
    const resolved = await agent.post(`/api/punches/conflicts/${conflictId}/resolve`).send({
      resolution: 'keep_approved',
      reason_code_id: await seedReasonCode({ domain: 'attendance_correction', code: 'WSC3E2E' }),
      note: 'الاعتماد كما هو — التعارض من انطباع خاطئ',
    })
    expect(
      resolved.status,
      `T-7 must refuse a post-final change — got ${resolved.status} (${resolved.text})`,
    ).toBe(409)
    expect(resolved.body).toMatchObject({ code: 'DailySheetImmutable' })

    // RUN 2 — a fresh run remains held because neither the conflict nor the final approval moved.
    const second = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const secondSlips = await slipsOf(second.run_id)
    const stillHeld = secondSlips.find((s) => s.person_id === conflicted.person.id)
    expect(stillHeld?.status, 'the legacy conflict remains held after T-7 refuses').toBe('halted')
    expect(stillHeld?.halt_reason).toBe('segment_conflict')

    // The run-1 slip is NOT retroactively un-halted: releasing is a rerun, not a rewrite.
    const runOne = await slipsOf(first.run_id)
    expect(
      runOne.find((s) => s.person_id === conflicted.person.id)?.status,
      'the ORIGINAL run stays halted — nothing rewrites history',
    ).toBe('halted')

    // The close remains blocked BY THE CONFLICT. Other close preconditions are outside this case.
    const client2 = await ownerPool().connect()
    let blockersAfter: string[]
    try {
      blockersAfter = (await collectBlockers(client2, periodRow)).map((b) => b.queue_item_id)
    } finally {
      client2.release()
    }
    expect(
      blockersAfter,
      'T-7 refusal leaves the legacy segment_conflict blocking the close',
    ).toContain(conflictId)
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
