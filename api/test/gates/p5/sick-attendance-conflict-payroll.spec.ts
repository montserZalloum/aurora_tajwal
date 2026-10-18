import { beforeEach, describe, expect, it } from 'vitest'
import { closeBlockers, createAccountingPeriodService, overrideBlocker } from '../../../src/money/payroll/close/periods.service.js'
import { PayrollRunModule } from '../../../src/money/payroll/payroll-run.module.js'
import { ClassificationModule } from '../../../src/operations/classification/classification.module.js'
import { createLeaveRequestService, createLeaveTypeService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { hasSickLeaveAttendanceConflict, reconcileSickLeaveAttendanceConflicts } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { runComputeInline } from '../../../src/money/payroll/run/compute.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { manualPair } from '../../../src/operations/attendance/ingestion/punches.service.js'
import { postAdjustment } from '../../../src/operations/attendance/segments/conflict-resolution.service.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveBalanceFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayCycleFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../../fixtures/p3/index.js'
import { seedDepartmentFixture } from '../../fixtures/p2/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'

const BASE_CTX: WriteContext = {
  actorId: 'G93-PAYROLL-TEST',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'G93-PAYROLL-TEST',
}

async function ensurePayrollTestActor(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'p5-fixture') ON CONFLICT (id) DO NOTHING`,
    [BASE_CTX.actorId],
  )
}

function attendanceCorrectionScope(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>): ScopeContext {
  return {
    principal: {
      userAccountId: BASE_CTX.actorId, realm: 'staff', roles: ['site_supervisor'],
      permissions: ['attendance.adjustment.create', 'attendance.punch.manage'], legalEntityId: month.org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: month.org.legalEntityId },
      { kind: 'department', ref: month.department.id },
      { kind: 'site', ref: month.org.siteId },
    ],
    asOf: '2026-05-31',
  }
}

async function reduceAttendanceToZero(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>, recordId: string) {
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1', [recordId],
  )
  if (!rows[0]) throw new Error(`missing attendance record ${recordId}`)
  return postAdjustment(recordId, {
    kind: 'approved_reduction', to_seconds: { seconds: 0 },
    reason_code_id: await seedReasonCode({ domain: 'attendance_correction', code: 'G93_PAYROLL_ZERO' }),
    note: 'تصحيح الساعات المسجلة إلى صفر', override_id: null, expected_version: rows[0].version,
  }, { ...BASE_CTX, legalEntityId: month.org.legalEntityId }, attendanceCorrectionScope(month))
}

async function manualPairFor(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>, date: string) {
  const serial = `G93-${month.person.id.slice(-12)}`
  const batch = await seedImportBatchFixture({ siteId: month.org.siteId, windowStart: date, windowEnd: date })
  const events = await seedPunchEventsFixture(batch.id, [
    {
      sourceRowNo: 1, deviceSerial: serial, rawBadge: serial, punchedAt: ammanInstant(date, '08:00'),
      punchState: 'check_in', personId: month.person.id, resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier', entryDateProvisional: date, cleaningState: 'kept',
    },
    {
      sourceRowNo: 2, deviceSerial: serial, rawBadge: serial, punchedAt: ammanInstant(date, '16:00'),
      punchState: 'check_out', personId: month.person.id, resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier', entryDateProvisional: date, cleaningState: 'kept',
    },
  ], { deviceSiteId: month.org.siteId })
  if (events.events.length !== 2) throw new Error('expected resolved IN and OUT punch evidence')
  return manualPair({
    in_event_id: events.events[0]!.id, out_event_id: events.events[1]!.id,
    reason_code_id: await seedReasonCode({ domain: 'attendance_correction', code: 'G93_PAYROLL_PAIR' }),
    note: 'اختبار ربط البصمتين',
  }, { ...BASE_CTX, legalEntityId: month.org.legalEntityId }, attendanceCorrectionScope(month))
}

describe('G-93 · sick conflict payroll, freeze, and close protections', () => {
  beforeEach(async () => {
    await seedPayrollRuleLayer()
    await ensurePayrollTestActor()
  })

  it.each([
    { typeKey: 'ANNUAL', label: 'annual' },
    { typeKey: 'SICK', label: 'sick' },
  ])('approves $label leave across Sun–Sat when the only attendance is on its rest day, with no conflict hold', async ({ typeKey }) => {
    const types = await seedLeaveTypesFixture()
    const leaveTypeId = types[typeKey]
    if (!leaveTypeId) throw new Error(`seedLeaveTypesFixture returned no ${typeKey} type`)
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      restWeekdays: [2], workedDays: [12], ssEnrolled: false,
    })
    if (typeKey === 'ANNUAL') {
      await seedLeaveBalanceFixture({
        personId: month.person.id, leaveTypeId, asOf: '2026-05-31', openingDays: '14.00', anchor: '2026-01-01',
      })
    }
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId,
      from: '2026-05-10', to: '2026-05-16', days: '7.00', status: 'requested',
    })
    const ctx = { ...BASE_CTX, legalEntityId: month.org.legalEntityId, actorRole: 'hr_officer' as const }
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, ctx)
    expect(approval.request.status).toBe('approved')
    const recheckConflict = await withTransaction((tx) => hasSickLeaveAttendanceConflict(
      tx, month.org.legalEntityId, month.person.id, '2026-05-12',
    ))
    expect(recheckConflict).toBe(false)

    new PayrollRunModule()
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id, status: 'queued' })
    const inputs = await readPayrollInputs(run.id, ctx)
    await withTransaction((tx) => runComputeInline(tx, run.id, ctx, inputs))

    const slip = await ownerPool().query<{ status: string; halt_reason: string | null }>(
      'SELECT status, halt_reason FROM payslip WHERE payroll_run_id = $1 AND person_id = $2',
      [run.id, month.person.id],
    )
    expect(slip.rows[0]?.halt_reason).not.toBe('sick_leave_attendance_conflict')
    const queue = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE legal_entity_id = $1
        AND kind = 'sick_leave_attendance_conflict' AND person_id = $2 AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id],
    )
    expect(queue.rows).toHaveLength(0)
  })

  it('uses the same fixed-pay exemption sets for attendance and leave on two contracts', async () => {
    await seedPayrollRuleLayer({
      parameters: { fingerprint_exempt_policy: { policy: 'fixed_salary_no_premiums' } },
    })
    const types = await seedLeaveTypesFixture()
    const exemptContract = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], fingerprintExempt: true, ssEnrolled: false,
    })
    const attendanceContract = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'يوميات', payRateKind: 'daily', payRate: '30.0000',
      workedDays: [12], personId: exemptContract.person.id, org: exemptContract.org,
      departmentId: exemptContract.department.id, jobTitleId: exemptContract.lookups.jobTitleIds[1], ssEnrolled: false,
    })
    await seedLeaveRequestFixture({
      personId: exemptContract.person.id, contractId: exemptContract.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })

    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: exemptContract.org.legalEntityId, personIds: [exemptContract.person.id],
    }))
    expect(measured.get(exemptContract.person.id)).toBeUndefined()
    const suppressedByExemptLeave = await withTransaction((tx) => hasSickLeaveAttendanceConflict(
      tx, exemptContract.org.legalEntityId, exemptContract.person.id, '2026-05-12',
    ))
    expect(suppressedByExemptLeave).toBe(false)

    await seedLeaveRequestFixture({
      personId: exemptContract.person.id, contractId: attendanceContract.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const payableSetsOverlap = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: exemptContract.org.legalEntityId, personIds: [exemptContract.person.id],
    }))
    expect(payableSetsOverlap.get(exemptContract.person.id)?.map((item) => item.entryDate)).toEqual(['2026-05-12'])
    const retainedByRecheck = await withTransaction((tx) => hasSickLeaveAttendanceConflict(
      tx, exemptContract.org.legalEntityId, exemptContract.person.id, '2026-05-12',
    ))
    expect(retainedByRecheck).toBe(true)
  })

  it('excludes unpaid, all-zero other, and fully-capped annual requests, but uses positive applied money even for unpaid kind', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12, 13, 14, 15, 16], restWeekdays: [2],
    })
    const allZeroOther = await createLeaveTypeService().create({
      kind: 'other',
      name_ar: 'إجازة أخرى بلا أجر',
      annual_entitlement_days: '0.00',
      accrual_rule: 'none',
      carries_over: false,
      expires_with_contract_year: false,
      balance_cap_days: null,
      requires_document: false,
      direct_grant: false,
      counts_toward_rest_week: false,
      window_kind: 'per_contract_year',
      tiers: [{ sequence: 1, from_day: 1, to_day: null, pay_percentage: '0.00', condition_kind: 'none', condition_evidence_required: false }],
    }, { ...BASE_CTX, requestId: 'G93-ALL-ZERO-OTHER' })
    const zeroEntry = (date: string) => [{ date, day_index: 1, pct: '0.00', pay_percentage: '0.00' }]
    const zeroUnpaid = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.UNPAID!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved', tierApplied: [],
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: allZeroOther.leave_type.id,
      from: '2026-05-13', to: '2026-05-13', days: '1.00', status: 'approved', tierApplied: [],
    })
    const fullyCappedAnnual = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-14', to: '2026-05-14', days: '1.00', status: 'approved', tierApplied: zeroEntry('2026-05-14'),
    })
    // Preserve the historical approved zero-entitlement shape: current approval refuses a
    // new zero-day cap, but legacy approved rows can still carry the explicit cap outcome.
    await ownerPool().query(
      'UPDATE leave_request SET capped_at_balance = true, entitlement_days_taken = 0 WHERE id = $1',
      [fullyCappedAnnual.id],
    )
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-16', to: '2026-05-16', days: '1.00', status: 'approved', tierApplied: [],
    })

    const excluded = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    // The empty legacy snapshot follows the same active annual tier fallback as leave pricing.
    expect(excluded.get(month.person.id)?.map((item) => item.entryDate)).toEqual(['2026-05-16'])

    // Preserve the earlier unpaid request's original 0% snapshot before configuring the live
    // unpaid type as paid below; only its new positive snapshot should qualify after the edit.
    await ownerPool().query(
      'UPDATE leave_request SET tier_applied = $2::jsonb WHERE id = $1',
      [zeroUnpaid.id, JSON.stringify(zeroEntry('2026-05-12'))],
    )
    await ownerPool().query(
      `UPDATE leave_tier SET pay_percentage = 100.00
        WHERE leave_type_id = $1 AND condition_kind = 'none' AND archived_at IS NULL`, [types.UNPAID],
    )
    try {
      await seedLeaveRequestFixture({
        personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.UNPAID!,
        from: '2026-05-15', to: '2026-05-15', days: '1.00', status: 'approved',
        tierApplied: [{ date: '2026-05-15', day_index: 1, pct: '100.00', pay_percentage: '100.00' }],
      })
      const paidUnpaidKind = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
        legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
      }))
      expect(paidUnpaidKind.get(month.person.id)?.map((item) => item.entryDate)).toEqual(['2026-05-15', '2026-05-16'])
    } finally {
      await ownerPool().query(
        `UPDATE leave_tier SET pay_percentage = 0.00
          WHERE leave_type_id = $1 AND condition_kind = 'none' AND archived_at IS NULL`, [types.UNPAID],
      )
    }
  })

  it('reuses the open sick item when annual leave overlaps and keeps one item per adjacent date', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [20, 21],
    })
    const sick = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-20', to: '2026-05-20', days: '1.00', status: 'approved',
      tierApplied: [{ date: '2026-05-20', day_index: 1, pct: '100.00', pay_percentage: '100.00' }],
    })
    const first = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    const originalItemId = first.get(month.person.id)?.[0]?.queueItemIds[0]
    if (!originalItemId) throw new Error('expected the initial sick conflict item')

    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-20', to: '2026-05-21', days: '2.00', status: 'approved',
      tierApplied: [20, 21].map((day, index) => ({
        date: `2026-05-${day}`, day_index: index + 1, pct: '100.00', pay_percentage: '100.00',
      })),
    })
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)?.map((item) => item.entryDate)).toEqual(['2026-05-20', '2026-05-21'])
    const queue = await ownerPool().query<{
      id: string; date: string; leave_type_names_ar: string[]; leave_request_ids: string[]
    }>(
      `SELECT id, subject_ref->>'entry_date' AS date,
              ARRAY(SELECT jsonb_array_elements_text(evidence->'leave_type_names_ar')) AS leave_type_names_ar,
              ARRAY(SELECT jsonb_array_elements_text(evidence->'leave_request_ids')) AS leave_request_ids
         FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'sick_leave_attendance_conflict'
          AND person_id = $2 AND subject_ref->>'entry_date' = ANY($3::text[]) AND status <> 'resolved'
        ORDER BY date`,
      [month.org.legalEntityId, month.person.id, ['2026-05-20', '2026-05-21']],
    )
    expect(queue.rows.map((row) => row.date)).toEqual(['2026-05-20', '2026-05-21'])
    expect(queue.rows).toHaveLength(2)
    expect(queue.rows.find((row) => row.date === '2026-05-20')?.id).toBe(originalItemId)
    expect(queue.rows.find((row) => row.date === '2026-05-20')?.leave_type_names_ar)
      .toEqual(expect.arrayContaining(['إجازة مرضية', 'إجازة سنوية']))
    expect(queue.rows.find((row) => row.date === '2026-05-20')?.leave_request_ids).toContain(sick.id)
    await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    const count = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'sick_leave_attendance_conflict'
          AND person_id = $2 AND subject_ref->>'entry_date' = ANY($3::text[]) AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id, ['2026-05-20', '2026-05-21']],
    )
    expect(count.rows[0]?.count).toBe(2)
  })

  it('measures attendance on a 0% capped tail of an otherwise paid annual request', async () => {
    const types = await seedLeaveTypesFixture()
    const annualTypeId = types.ANNUAL
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL type')
    const month = await seedPayrollMonthFixture({
      period: '2026-07', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: annualTypeId, asOf: '2026-07-31', openingDays: '1.00', anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: annualTypeId,
      from: '2026-07-06', to: '2026-07-07', days: '2.00', status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...BASE_CTX, legalEntityId: month.org.legalEntityId })
    expect(approval.capped_at_balance).toBe(true)
    expect(approval.tier_applied).toMatchObject([{ pct: '100.00' }, { pct: '0.00' }])

    await manualPairFor(month, '2026-07-07')
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)?.map((item) => item.entryDate)).toEqual(['2026-07-07'])
  })

  it('keeps the 0% sick tail date in an otherwise eligible request conflict', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-07', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [7], ssEnrolled: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-07-06', to: '2026-07-07', days: '2.00', status: 'approved',
      tierApplied: [
        { date: '2026-07-06', day_index: 1, pct: '100.00', pay_percentage: '100.00' },
        { date: '2026-07-07', day_index: 2, pct: '0.00', pay_percentage: '0.00' },
      ],
    })

    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)?.map((item) => item.entryDate)).toEqual(['2026-07-07'])
  })

  it.each([
    { typeKey: 'SICK', label: 'sick', nameAr: 'إجازة مرضية' },
    { typeKey: 'ANNUAL', label: 'annual', nameAr: 'إجازة سنوية' },
  ])('rechecks live attendance after prefetched inputs and holds every $label contract at zero', async ({ typeKey, nameAr }) => {
    const types = await seedLeaveTypesFixture()
    const leaveTypeId = types[typeKey]
    if (!leaveTypeId) throw new Error(`seedLeaveTypesFixture returned no ${typeKey} type`)
    const conflicted = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const secondContract = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000',
      workedDays: [], personId: conflicted.person.id, org: conflicted.org, departmentId: conflicted.department.id,
      jobTitleId: conflicted.lookups.jobTitleIds[1],
    })
    const unaffected = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], org: conflicted.org, departmentId: conflicted.department.id, ssEnrolled: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: conflicted.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id, status: 'queued' })

    // This is the exact start-path shape: payroll has already prefetched the employee's inputs,
    // then an approved paid-leave request arrives before the final in-transaction price pass.
    const prefetched = await readPayrollInputs(run.id, BASE_CTX)
    const oldInput = prefetched.find((input) => input.contract.id === conflicted.contract.id)
    expect(oldInput?.leaveRequests).toHaveLength(0)
    expect(oldInput?.rollup.basicSeconds).toBeGreaterThan(0)

    const request = await seedLeaveRequestFixture({
      personId: conflicted.person.id, contractId: conflicted.contract.id, leaveTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const ctx = { ...BASE_CTX, legalEntityId: conflicted.org.legalEntityId }
    await withTransaction((tx) => runComputeInline(tx, run.id, ctx, prefetched))
    const readContext: ScopeContext = {
      principal: {
        userAccountId: BASE_CTX.actorId,
        realm: 'staff',
        roles: ['payroll_accountant'],
        permissions: ['payroll.run.read'],
        legalEntityId: conflicted.org.legalEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: conflicted.org.legalEntityId }],
      asOf: '2026-05-31',
    }
    const runResponse = await createPayrollRunService().get(readContext, run.id)
    expect(runResponse.halts.find((halt) => halt.reason === 'sick_leave_attendance_conflict'))
      .toMatchObject({ conflict_dates: ['2026-05-12'], conflict_leave_type_names_ar: [nameAr] })

    const { rows: slips } = await ownerPool().query<{
      person_id: string
      employment_contract_id: string
      status: string
      halt_reason: string | null
      gross: string
      deductions: string
      net: string
    }>(
      `SELECT person_id, employment_contract_id, status, halt_reason,
              gross::text, deductions::text, net::text
         FROM payslip WHERE payroll_run_id = $1 ORDER BY person_id, employment_contract_id`,
      [run.id],
    )
    const conflictSlips = slips.filter((slip) => slip.person_id === conflicted.person.id)
    expect(conflictSlips.map((slip) => slip.employment_contract_id).sort()).toEqual(
      [conflicted.contract.id, secondContract.contract.id].sort(),
    )
    for (const slip of conflictSlips) {
      expect(slip).toMatchObject({
        status: 'halted',
        halt_reason: 'sick_leave_attendance_conflict',
        gross: '0.0000',
        deductions: '0.0000',
        net: '0.0000',
      })
      const lines = await ownerPool().query('SELECT id FROM payslip_line WHERE payslip_id = (SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2)', [run.id, slip.employment_contract_id])
      expect(lines.rows, 'neither basic attendance nor leave pay is priced for the conflicted person').toHaveLength(0)
    }

    const otherSlip = slips.find((slip) => slip.person_id === unaffected.person.id)
    expect(otherSlip?.status, `unrelated person result: ${JSON.stringify(otherSlip)}`).toBe('computed')
    const basicLines = await ownerPool().query(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'basic'`,
      [run.id, unaffected.person.id],
    )
    expect(basicLines.rows.length, 'unrelated people continue through the same run').toBeGreaterThan(0)

    const queue = await ownerPool().query<{
      id: string; status: string; blocks_close: boolean; evidence: Record<string, unknown>
    }>(
      `SELECT id, status, blocks_close, evidence FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'sick_leave_attendance_conflict'
          AND person_id = $2 AND subject_ref->>'entry_date' = '2026-05-12'`,
      [conflicted.org.legalEntityId, conflicted.person.id],
    )
    expect(queue.rows).toHaveLength(1)
    expect(queue.rows[0]).toMatchObject({ status: 'open', blocks_close: true })
    expect(queue.rows[0]?.evidence).toMatchObject({
      entry_date: '2026-05-12',
      leave_request_ids: [request.id],
    })
  })

  it('keeps an earlier per-contract halt reason while attaching the sick conflict detail', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], ssEnrolled: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id, status: 'queued' })
    const original = await readPayrollInputs(run.id, BASE_CTX)
    const prefetched = original.map((input) => input.contract.id === month.contract.id
      ? { ...input, halt: { reason: 'no_rule' as const, ruleIds: ['earlier-rule-halt'] } }
      : input)

    await withTransaction((tx) => runComputeInline(tx, run.id, {
      ...BASE_CTX, legalEntityId: month.org.legalEntityId,
    }, prefetched))

    const readContext: ScopeContext = {
      principal: {
        userAccountId: BASE_CTX.actorId, realm: 'staff', roles: ['payroll_accountant'],
        permissions: ['payroll.run.read'], legalEntityId: month.org.legalEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: month.org.legalEntityId }], asOf: '2026-05-31',
    }
    const result = await createPayrollRunService().get(readContext, run.id)
    expect(result.halts.find((halt) => halt.employment_contract_id === month.contract.id)).toMatchObject({
      reason: 'no_rule', rule_ids: ['earlier-rule-halt'], conflict_dates: ['2026-05-12'],
    })
  })

  it.each([
    { typeKey: 'SICK', label: 'sick' },
    { typeKey: 'ANNUAL', label: 'annual' },
    { typeKey: 'BEREAVEMENT', label: 'bereavement' },
    { typeKey: 'OTHER', label: 'other-paid' },
  ])('keeps the fixed-pay exemption when attendance overlaps approved $label leave', async ({ typeKey }) => {
    await seedPayrollRuleLayer({
      parameters: { fingerprint_exempt_policy: { policy: 'fixed_salary_no_premiums' } },
    })
    const types = await seedLeaveTypesFixture()
    let leaveTypeId = types[typeKey]
    if (typeKey === 'OTHER') {
      const other = await createLeaveTypeService().create({
        kind: 'other', name_ar: 'إجازة تدريب مدفوعة', annual_entitlement_days: '0.00', accrual_rule: 'none',
        carries_over: false, expires_with_contract_year: false, balance_cap_days: null,
        requires_document: false, direct_grant: false, counts_toward_rest_week: true,
        window_kind: 'per_contract_year',
        tiers: [{ sequence: 1, from_day: 1, to_day: null, pay_percentage: '100.00', condition_kind: 'none', condition_evidence_required: false }],
      }, { ...BASE_CTX, requestId: 'G93-FIXED-OTHER' })
      leaveTypeId = other.leave_type.id
    }
    if (!leaveTypeId) throw new Error(`seedLeaveTypesFixture returned no ${typeKey} type`)
    const exempt = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], fingerprintExempt: true, ssEnrolled: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: exempt.person.id, contractId: exempt.contract.id, leaveTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...BASE_CTX, actorRole: 'hr_officer', legalEntityId: exempt.org.legalEntityId })
    expect(approval.request.status, 'fixed-pay-exempt punches do not refuse paid-leave approval').toBe('approved')
    const period = await seedAccountingPeriodFixture({ departmentId: exempt.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id, status: 'queued' })
    new PayrollRunModule()

    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: exempt.org.legalEntityId,
      personIds: [exempt.person.id],
    }))
    expect(measured.has(exempt.person.id), 'fixed-pay exemption suppresses the leave line on the date').toBe(false)

    await withTransaction((tx) => runComputeInline(tx, run.id, {
      ...BASE_CTX, legalEntityId: exempt.org.legalEntityId,
    }))
    const slip = await ownerPool().query<{ status: string; halt_reason: string | null }>(
      'SELECT status, halt_reason FROM payslip WHERE payroll_run_id = $1 AND person_id = $2',
      [run.id, exempt.person.id],
    )
    expect(slip.rows[0]).toEqual({ status: 'computed', halt_reason: null })
    const queue = await ownerPool().query(
      `SELECT id FROM review_queue_item WHERE legal_entity_id = $1
        AND kind = 'sick_leave_attendance_conflict' AND person_id = $2 AND status <> 'resolved'`,
      [exempt.org.legalEntityId, exempt.person.id],
    )
    expect(queue.rows).toHaveLength(0)
  })

  it('does not measure a cancelled sick request as an active leave conflict', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], ssEnrolled: false,
    })
    const requested = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const cancelled = await createLeaveRequestService().decide(requested.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...BASE_CTX, legalEntityId: month.org.legalEntityId }, 'cancel')
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)).toBeUndefined()
    const queue = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE legal_entity_id = $1
        AND kind = 'sick_leave_attendance_conflict' AND person_id = $2 AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id],
    )
    expect(cancelled.request.status).toBe('cancelled')
    expect(queue.rows, `cancelled request ${requested.id} has no payroll conflict`).toHaveLength(0)
  })

  it('halts only the free-date cycle half whose own date window contains the conflict', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-04', attendanceType: 'يوميات', payRateKind: 'daily', payRate: '24.0000',
      workedDays: [28], ssEnrolled: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-04-28', to: '2026-04-28', days: '1.00', status: 'approved',
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-04-13', periodEnd: '2026-05-17',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const run = await seedPayrollRunFixture({ versionKind: 'audit', payCycleId: cycle.id, status: 'queued' })

    await withTransaction((tx) => runComputeInline(tx, run.id, {
      ...BASE_CTX, legalEntityId: month.org.legalEntityId,
    }))

    const slips = await ownerPool().query<{ period_ref: string; status: string; halt_reason: string | null }>(
      `SELECT period_ref::text, status, halt_reason FROM payslip
        WHERE payroll_run_id = $1 AND person_id = $2 ORDER BY period_ref`,
      [run.id, month.person.id],
    )
    expect(slips.rows).toEqual([
      { period_ref: '2026-04', status: 'halted', halt_reason: 'sick_leave_attendance_conflict' },
      { period_ref: '2026-05', status: 'computed', halt_reason: null },
    ])
  })

  it('does not freeze a cycle for a same-month queue date outside its actual window', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [25], ssEnrolled: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-25', to: '2026-05-25', days: '1.00', status: 'approved',
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-04-13', periodEnd: '2026-05-17',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: run.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))

    await expect(createPayrollRunService().freeze(run.id, { reason: 'تجميد دورة الدفع' }, {
      ...BASE_CTX, legalEntityId: month.org.legalEntityId,
    })).resolves.toEqual({ run_id: run.id, frozen: true, status: 'frozen' })
  })

  it('keeps a frozen payment run and open month unchanged when attendance arrives afterwards', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], ssEnrolled: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: run.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    const payroll = createPayrollRunService()
    await expect(payroll.freeze(run.id, { reason: 'تجميد نسخة الدفع قبل وصول إثبات الدوام' }, {
      ...BASE_CTX, legalEntityId: month.org.legalEntityId,
    })).resolves.toEqual({ run_id: run.id, frozen: true, status: 'frozen' })

    // Registration installs the additive attendance writer observer used by T-6 pairing.
    new PayrollRunModule()
    const paired = await manualPairFor(month, '2026-05-12')
    if (!paired.record) throw new Error('real T-6 pairing did not retain an attendance record')
    const retained = await ownerPool().query<{ payable_seconds: number; voided_by_reattribution: boolean }>(
      'SELECT payable_seconds, voided_by_reattribution FROM attendance_record WHERE id = $1', [paired.record.id],
    )
    expect(retained.rows[0]?.payable_seconds).toBeGreaterThan(0)
    expect(retained.rows[0]?.voided_by_reattribution).toBe(false)
    const periodState = await ownerPool().query<{ status: string }>(
      'SELECT status FROM accounting_period WHERE id = $1', [period.id],
    )
    expect(periodState.rows[0]?.status, 'late evidence never reopens the accounting period').toBe('open')
    const runState = await ownerPool().query<{ status: string; frozen: boolean }>(
      'SELECT status, frozen FROM payroll_run WHERE id = $1', [run.id],
    )
    expect(runState.rows[0]).toMatchObject({ status: 'frozen', frozen: true })
    const conflict = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND person_id = $1 AND subject_ref->>'entry_date' = '2026-05-12' AND status <> 'resolved'`,
      [month.person.id],
    )
    expect(conflict.rows).toEqual([{ status: 'open' }])
  })

  it('finds a sick conflict in a close department from the attendance record department', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], ssEnrolled: false,
    })
    const attendanceDepartment = await seedDepartmentFixture({ n: 93, siteId: month.org.siteId })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    await ownerPool().query(
      `UPDATE attendance_record SET department_id = $2
        WHERE legal_entity_id = $1 AND person_id = $3 AND entry_date = '2026-05-12'::date`,
      [month.org.legalEntityId, attendanceDepartment.id, month.person.id],
    )
    const period = await seedAccountingPeriodFixture({ departmentId: attendanceDepartment.id, yearMonth: '2026-05' })

    const blockers = await closeBlockers(period.id, { ...BASE_CTX, legalEntityId: month.org.legalEntityId })
    expect(blockers.items).toContainEqual(expect.objectContaining({
      kind: 'sick_leave_attendance_conflict',
    }))
  })

  it.each([
    { typeKey: 'SICK', label: 'sick' },
    { typeKey: 'ANNUAL', label: 'annual' },
  ])('forces close and freeze blockers for $label leave, then clears them after R8 correction', async ({ typeKey }) => {
    const types = await seedLeaveTypesFixture()
    const leaveTypeId = types[typeKey]
    if (!leaveTypeId) throw new Error(`seedLeaveTypesFixture returned no ${typeKey} type`)
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], ssEnrolled: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const ctx = { ...BASE_CTX, legalEntityId: month.org.legalEntityId }
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId,
      personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)).toHaveLength(1)
    const queue = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE legal_entity_id = $1
        AND kind = 'sick_leave_attendance_conflict' AND person_id = $2 AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id],
    )
    const queueItemId = queue.rows[0]?.id
    if (!queueItemId) throw new Error('the positive live measurement did not raise a conflict item')

    const blockers = await closeBlockers(period.id, ctx)
    expect(blockers.items).toContainEqual(expect.objectContaining({
      kind: 'sick_leave_attendance_conflict', queue_item_id: queueItemId,
    }))
    await expect(createAccountingPeriodService().proposeClose(
      period.id, { reason_code_id: null, note: null }, ctx,
    )).rejects.toMatchObject({
      code: 'BlockingItems',
      details: {
        items: expect.arrayContaining([expect.objectContaining({
          kind: 'sick_leave_attendance_conflict', queue_item_id: queueItemId,
        })]),
      },
    })
    await expect(overrideBlocker(period.id, {
      queue_item_id: queueItemId, reason_code_id: null, note: 'محاولة تجاوز اختبارية',
    }, ctx)).rejects.toMatchObject({
      code: 'ValidationFailed', status: 409,
      messageAr: expect.stringContaining('تصحيح إجازة معتمدة'),
    })

    const run = await seedPayrollRunFixture({
      versionKind: 'payment', accountingPeriodId: period.id, status: 'completed',
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    const payroll = createPayrollRunService()
    await expect(payroll.freeze(run.id, { reason: 'تجميد نسخة الدفع' }, ctx)).rejects.toMatchObject({
      code: 'SickLeaveAttendanceConflict',
      messageAr: expect.stringContaining('تصحيح إجازة معتمدة'),
      details: { queue_item_id: queueItemId, entry_date: '2026-05-12' },
    })

    // Resolve through the real T-1 adjustment service; the original row remains correction
    // history and the zero payable measurement clears without changing approved leave.
    new PayrollRunModule()
    new ClassificationModule()
    const records = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE legal_entity_id = $1 AND person_id = $2
        AND entry_date = '2026-05-12'::date AND NOT voided_by_reattribution`,
      [month.org.legalEntityId, month.person.id],
    )
    if (!records.rows[0]) throw new Error('expected the retained attendance record for the correction measurement')
    await reduceAttendanceToZero(month, records.rows[0]!.id)
    const closed = await ownerPool().query<{
      status: string; resolution_kind: string | null; resolved_by: string | null
    }>(
      `SELECT status, resolution_kind, resolved_by FROM review_queue_item WHERE id = $1`, [queueItemId],
    )
    expect(closed.rows[0]).toEqual({
      status: 'resolved', resolution_kind: 'condition_cleared', resolved_by: 'system',
    })
    const closeAudit = await ownerPool().query(
      `SELECT id FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = $1
        AND after->>'resolution_kind' = 'condition_cleared'`, [queueItemId],
    )
    expect(closeAudit.rows.length, 'the live correction closure preserves audit history').toBeGreaterThan(0)

    const resolvedRun = await seedPayrollRunFixture({
      versionKind: 'audit', accountingPeriodId: period.id, status: 'queued',
    })
    const resolvedInputs = await readPayrollInputs(resolvedRun.id, ctx)
    const correctedInput = resolvedInputs.find((input) => input.contract.id === month.contract.id)
    expect(correctedInput?.rollup.basicSeconds,
      'after the T-1 zero-hour correction, the conflicted date contributes no payroll basic hours').toBe(0)
    await withTransaction((tx) => runComputeInline(tx, resolvedRun.id, ctx, resolvedInputs))
    const resolvedSlip = await ownerPool().query<{ status: string; halt_reason: string | null }>(
      'SELECT status, halt_reason FROM payslip WHERE payroll_run_id = $1 AND person_id = $2',
      [resolvedRun.id, month.person.id],
    )
    expect(resolvedSlip.rows[0]).toEqual({ status: 'computed', halt_reason: null })
    const resolvedLines = await ownerPool().query<{ line_type: string; amount: string }>(
      `SELECT line_type, amount::text FROM payslip_line
        WHERE payslip_id = (SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2)`,
      [resolvedRun.id, month.person.id],
    )
    // Base leave is 600 × 28,800 / (8 × 31 × 3,600) = 19.354838… JOD. PD-767
    // carries the earlier basic/rest exact remainder (3.722084… exact, 3.7220 stored),
    // so the person-month total is cut once and the final leave line is 19.3549 JOD.
    expect(resolvedLines.rows.find((line) => line.line_type === 'leave_pay')?.amount,
      'one paid eight-hour leave day with the PD-767 person-month remainder').toBe('19.3549')

    await ownerPool().query(
      `UPDATE payslip SET status = 'halted', halt_reason = 'sick_leave_attendance_conflict',
              gross = 0, deductions = 0, net = 0 WHERE id = $1`,
      [slip.id],
    )
    await expect(payroll.freeze(run.id, { reason: 'تجميد نسخة الدفع' }, ctx)).rejects.toMatchObject({
      code: 'SickLeaveAttendanceConflict',
      messageAr: expect.stringContaining('تصحيح إجازة معتمدة'),
      details: { payslip_id: slip.id, person_id: month.person.id },
    })
    const stillRetained = await ownerPool().query<{ status: string }>(
      `SELECT status FROM leave_request WHERE id = $1`, [request.id],
    )
    expect(stillRetained.rows[0]?.status).toBe('approved')
  })

  it('resolves through T-1 correction and retains attendance created through T-6 pairing', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const priorOwner = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const nextOwner = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], org: priorOwner.org, departmentId: priorOwner.department.id,
    })
    await seedLeaveRequestFixture({
      personId: priorOwner.person.id, contractId: priorOwner.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    new PayrollRunModule()
    new ClassificationModule()
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: priorOwner.org.legalEntityId,
      personIds: [priorOwner.person.id],
    }))
    const oldConflict = measured.get(priorOwner.person.id)?.[0]
    if (!oldConflict) throw new Error('expected a conflict for the original attendance owner')
    const record = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1
        AND entry_date = '2026-05-12'::date AND NOT voided_by_reattribution`,
      [priorOwner.contract.id],
    )
    const attendanceRecordId = record.rows[0]?.id
    if (!attendanceRecordId) throw new Error('expected the original attendance record')
    await reduceAttendanceToZero(priorOwner, attendanceRecordId)
    const closed = await ownerPool().query<{ status: string; resolution_kind: string | null }>(
      'SELECT status, resolution_kind FROM review_queue_item WHERE id = $1', [oldConflict.queueItemIds[0]],
    )
    expect(closed.rows[0]).toEqual({ status: 'resolved', resolution_kind: 'condition_cleared' })
    const paired = await manualPairFor(nextOwner, '2026-05-12')
    expect(paired.pair.id).toEqual(expect.any(String))
    if (!paired.record) throw new Error('manual T-6 pairing should attribute an attendance record')
    const retained = await ownerPool().query<{ person_id: string; voided_by_reattribution: boolean; payable_seconds: number }>(
      'SELECT person_id, voided_by_reattribution, payable_seconds FROM attendance_record WHERE id = $1',
      [paired.record.id],
    )
    expect(retained.rows[0]).toMatchObject({ person_id: nextOwner.person.id, voided_by_reattribution: false })
    expect(retained.rows[0]!.payable_seconds).toBeGreaterThan(0)
  })
})
