import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAccountingPeriodService, createLeaveRequestService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { SICK_LEAVE_ATTENDANCE_CONFLICT } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { drainClassificationRequests } from '../../../src/operations/classification/index.js'
import { attendanceDayFacts, attendanceDayFactsForUnassessedDayGaps } from '../../../src/operations/attendance/facts/day-facts.js'
import { reconcileSickLeaveAttendanceConflicts } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedDisbursementFixture } from '../../fixtures/p1/index.js'
import {
  approveAttendanceDaysFixture,
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const APPROVER: WriteContext = {
  actorId: 'GDP-CORRECT-ORIGINAL-APPROVER',
  actorRole: 'hr',
  realm: 'staff',
  requestId: 'GDP-CORRECT-ORIGINAL-APPROVAL',
}

/** The assertion is deliberately kind-agnostic: it passes vacuously before annual items land. */
async function everyOpenLeaveAttendanceConflictItemForPersonDateIsClosed(
  legalEntityId: string,
  personId: string,
  date: string,
): Promise<void> {
  const { rows } = await ownerPool().query(
    `SELECT id, status FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = $2 AND person_id = $3
        AND subject_ref->>'entry_date' = $4 AND status <> 'resolved'`,
    [legalEntityId, SICK_LEAVE_ATTENDANCE_CONFLICT, personId, date],
  )
  expect(rows, `all measured leave-attendance items for ${date} should have been rechecked`).toEqual([])
}

function factsScope(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>): ScopeContext {
  return {
    principal: {
      userAccountId: 'GDP-CORRECT-FACT-READER', realm: 'staff', roles: ['hr'],
      permissions: ['attendance.person_day.read'], legalEntityId: month.org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: month.org.legalEntityId }],
    asOf: '2026-05-31',
  }
}

describe('P-5 · controlled correction of an approved leave', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  beforeEach(async () => {
    await seedPayrollRuleLayer()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('replaces worked annual dates while preserving attendance and the original approval history', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [],
    })
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [18, 20],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1],
    })
    const balance = await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-17', to: '2026-05-21', days: '5.00', status: 'requested',
    })
    const approved = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
    const beforeOriginal = await ownerPool().query<{
      status: string; approved_by: string | null; decided_at: string; tier_applied: unknown
    }>(
      `SELECT status, approved_by, decided_at::text, tier_applied FROM leave_request WHERE id = $1`,
      [request.id],
    )
    const beforeAttendance = await ownerPool().query(
      `SELECT id, employment_contract_id, entry_date::text, payable_seconds, device_seconds,
              source_flag, punch_pair_id, voided_by_reattribution
         FROM attendance_record WHERE person_id = $1 AND entry_date BETWEEN '2026-05-17' AND '2026-05-21'
        ORDER BY id`,
      [month.person.id],
    )
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const { agent: proposer, userAccountId: proposerId } = await app.asStaff()
    const { agent: approver, userAccountId: approverId } = await app.asStaff()

    const proposed = await proposer.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'replace',
      ranges: [
        { from_date: '2026-05-17', to_date: '2026-05-17' },
        { from_date: '2026-05-19', to_date: '2026-05-19' },
        { from_date: '2026-05-21', to_date: '2026-05-21' },
      ],
      reason_code_id: reasonCodeId,
      note: 'عمل الموظف في يوم الحضور المثبت',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const correctionId = proposed.body.correction.id as string

    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق من الحضور' })
    expect(decided.status, decided.text).toBe(200)

    const original = await ownerPool().query<{
      status: string; approved_by: string | null; decided_at: string; tier_applied: unknown
    }>(
      `SELECT status, approved_by, decided_at::text, tier_applied FROM leave_request WHERE id = $1`,
      [request.id],
    )
    expect(original.rows[0]).toMatchObject({
      status: 'superseded',
      approved_by: beforeOriginal.rows[0]?.approved_by,
      decided_at: beforeOriginal.rows[0]?.decided_at,
      tier_applied: beforeOriginal.rows[0]?.tier_applied,
    })
    const replacements = await ownerPool().query<{ from_date: string; to_date: string; status: string; counts_toward_rest_week: boolean }>(
      `SELECT from_date::text, to_date::text, status, counts_toward_rest_week
         FROM leave_request WHERE supersedes_leave_request_id = $1 ORDER BY from_date`,
      [request.id],
    )
    expect(replacements.rows).toEqual([
      { from_date: '2026-05-17', to_date: '2026-05-17', status: 'approved', counts_toward_rest_week: true },
      { from_date: '2026-05-19', to_date: '2026-05-19', status: 'approved', counts_toward_rest_week: true },
      { from_date: '2026-05-21', to_date: '2026-05-21', status: 'approved', counts_toward_rest_week: true },
    ])
    const afterAttendance = await ownerPool().query(
      `SELECT id, employment_contract_id, entry_date::text, payable_seconds, device_seconds,
              source_flag, punch_pair_id, voided_by_reattribution
         FROM attendance_record WHERE person_id = $1 AND entry_date BETWEEN '2026-05-17' AND '2026-05-21'
        ORDER BY id`,
      [month.person.id],
    )
    expect(afterAttendance.rows).toEqual(beforeAttendance.rows)

    // The worked date becomes a work day; the retained dates remain approved leave.
    await drainClassificationRequests()
    const facts = await attendanceDayFacts(factsScope(attendanceMonth), {
      employmentContractIds: [attendanceMonth.contract.id], from: '2026-05-17', to: '2026-05-21',
    })
    expect(facts.map(({ date, status }) => [date, status])).toEqual([
      ['2026-05-17', 'absent'], ['2026-05-18', 'present'], ['2026-05-19', 'absent'],
      ['2026-05-20', 'present'], ['2026-05-21', 'absent'],
    ])
    const leaveFacts = await attendanceDayFacts(factsScope(month), {
      employmentContractIds: [month.contract.id], from: '2026-05-17', to: '2026-05-21',
    })
    expect(leaveFacts.map(({ date, status }) => [date, status])).toEqual([
      ['2026-05-17', 'leave'], ['2026-05-18', 'absent'], ['2026-05-19', 'leave'],
      ['2026-05-20', 'absent'], ['2026-05-21', 'leave'],
    ])
    const gapFacts = await attendanceDayFactsForUnassessedDayGaps(
      factsScope(month),
      { employmentContractIds: [month.contract.id], from: '2026-05-17', to: '2026-05-21' },
      new Map(),
    )
    // The removed approval no longer hides the worked date from R10; retained leave days
    // remain day states, not unassessed work-day gaps.
    expect(gapFacts.map(({ date }) => date)).toEqual(['2026-05-18', '2026-05-20'])
    await everyOpenLeaveAttendanceConflictItemForPersonDateIsClosed(month.org.legalEntityId, month.person.id, '2026-05-18')
    await everyOpenLeaveAttendanceConflictItemForPersonDateIsClosed(month.org.legalEntityId, month.person.id, '2026-05-20')

    const movements = await ownerPool().query<{ taken: string; available: string; leave_request_id: string | null; leave_correction_id: string | null }>(
      `SELECT taken::text, available::text, leave_request_id, leave_correction_id
         FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2 ORDER BY created_at, id`,
      [month.person.id, types.ANNUAL],
    )
    expect(movements.rows.filter((row) => row.leave_correction_id === correctionId)).toHaveLength(4)
    expect(movements.rows.filter((row) => row.leave_request_id === request.id && row.leave_correction_id === null)).toHaveLength(1)
    expect(movements.rows.reduce((total, row) => total + Number(row.taken), 0)).toBe(3)
    expect(movements.rows.reduce((total, row) => total + Number(row.available), 0)).toBe(2)

    const history = await proposer.get(`/api/leave-corrections?person=${month.person.id}`)
    expect(history.status, history.text).toBe(200)
    expect(history.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: correctionId, status: 'approved', original_leave_request_id: request.id }),
    ]))
    const classifications = await ownerPool().query<{ scope_kind: string; scope_ref: string; period: string; status: string }>(
      `SELECT scope_kind, scope_ref, period::text, status FROM classification_request
        WHERE legal_entity_id = $1 AND source_ref = $2`,
      [month.org.legalEntityId, correctionId],
    )
    expect(classifications.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ scope_kind: 'contract', scope_ref: month.contract.id, period: '2026-05' }),
      expect.objectContaining({ scope_kind: 'contract', scope_ref: attendanceMonth.contract.id, period: '2026-05' }),
    ]))

    // A newly computed payment prices both worked dates as basic and all three retained dates as leave.
    await seedTaxBracketsFixture()
    await approveAttendanceDaysFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const payroll = createPayrollRunService()
    const run = await payroll.start({ accounting_period_id: period.id, version_kind: 'payment' }, {
      ...APPROVER, actorId: proposerId, legalEntityId: month.org.legalEntityId,
    })
    const priced = await ownerPool().query<{
      employment_contract_id: string; line_type: string; quantity_seconds: string | null; amount: string
    }>(
      `SELECT p.employment_contract_id, l.line_type, SUM(l.quantity_seconds)::text AS quantity_seconds,
              SUM(l.amount)::text AS amount
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type IN ('basic', 'leave_pay')
        GROUP BY p.employment_contract_id, l.line_type`,
      [run.run_id, month.person.id],
    )
    expect(priced.rows).toEqual(expect.arrayContaining([
      // The basic line includes monthly rest entitlement; the two preserved 8h attendance
      // dates contribute 57,600 basic seconds on this distinct attendance contract.
      expect.objectContaining({ employment_contract_id: attendanceMonth.contract.id, line_type: 'basic', quantity_seconds: '57600' }),
      // Three retained 100% leave days: 600 × 24 / 248 = 58.0645 JOD.
      expect.objectContaining({ employment_contract_id: month.contract.id, line_type: 'leave_pay', quantity_seconds: '86400', amount: '58.0645' }),
    ]))
    await payroll.freeze(run.run_id, { reason: 'اعتماد النسخة النهائية قبل الإقفال' }, {
      ...APPROVER, actorId: proposerId, legalEntityId: month.org.legalEntityId,
    })
    await seedDisbursementFixture({ personId: month.person.id, bankId: month.lookups.bankIds[0]! })
    const assembled = await proposer.post('/api/settlements').send({ period: '2026-05', person_id: month.person.id })
    expect(assembled.status, assembled.text).toBe(201)
    const settlementId = assembled.body.settlement.id as string
    const settled = await proposer.post(`/api/settlements/${settlementId}/settle`).send()
    expect(settled.status, settled.text).toBe(201)
    const paymentFile = await proposer.post('/api/payments/files').send({ scope: '2026-05', channel: 'bank' })
    expect(paymentFile.status, paymentFile.text).toBe(201)
    const close = createAccountingPeriodService()
    const closeContext = { ...APPROVER, actorId: proposerId, legalEntityId: month.org.legalEntityId }
    await expect(close.proposeClose(period.id, { reason_code_id: null, note: null }, closeContext))
      .resolves.toMatchObject({ status: 'proposed' })
    await expect(close.approveClose(period.id, { reason_code_id: null, note: null }, {
      ...closeContext, actorId: approverId,
    })).resolves.toMatchObject({ status: 'closed' })
    expect(approved.request.status).toBe('approved')
    expect(balance.id).toBeTruthy()
  })

  it('re-measures the registered leave-attendance conflict kind and closes a cleared sick item', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await seedLeaveRequestFixture({
      personId: leaveMonth.person.id, contractId: leaveMonth.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: leaveMonth.org.legalEntityId })
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      personId: leaveMonth.person.id, org: leaveMonth.org, departmentId: leaveMonth.department.id,
      jobTitleId: leaveMonth.lookups.jobTitleIds[1],
    })
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: leaveMonth.org.legalEntityId, personIds: [leaveMonth.person.id],
    }))
    expect(measured.get(leaveMonth.person.id)).toHaveLength(1)
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const { agent: proposer } = await app.asStaff()
    const { agent: approver } = await app.asStaff()
    const proposed = await proposer.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'cancel', ranges: [], reason_code_id: reasonCodeId, note: 'عمل الموظف خلال الإجازة',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const correctionId = proposed.body.correction.id as string
    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تمت المطابقة' })
    expect(decided.status, decided.text).toBe(200)

    const queue = await ownerPool().query<{ status: string; resolution_kind: string; resolved_by: string | null }>(
      `SELECT status, resolution_kind, resolved_by FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = $2 AND person_id = $3
          AND subject_ref->>'entry_date' = '2026-05-12'`,
      [leaveMonth.org.legalEntityId, SICK_LEAVE_ATTENDANCE_CONFLICT, leaveMonth.person.id],
    )
    expect(queue.rows).toEqual([{ status: 'resolved', resolution_kind: 'condition_cleared', resolved_by: 'system' }])
    const attendance = await ownerPool().query<{ payable_seconds: number; voided_by_reattribution: boolean }>(
      `SELECT payable_seconds, voided_by_reattribution FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'`,
      [attendanceMonth.contract.id],
    )
    expect(attendance.rows).toEqual([{ payable_seconds: 28800, voided_by_reattribution: false }])
    const beforeRetry = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE leave_correction_id = $1', [correctionId],
    )
    const repeated = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'إعادة المحاولة' })
    expect(repeated.status, repeated.text).toBe(409)
    const afterRetry = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE leave_correction_id = $1', [correctionId],
    )
    expect(afterRetry.rows).toEqual(beforeRetry.rows)
    for (const action of ['approve', 'reject', 'cancel'] as const) {
      const response = await proposer.post(`/api/leave-requests/${request.id}/${action}`).send({
        note: 'محاولة قرار عادي بعد التصحيح', document_key: null, condition_kind: null,
      })
      expect(response.status, `${action}: ${response.text}`).toBe(409)
      expect(response.body.message_en).toContain('superseded')
    }
  })

  it('recomputes the retained sick day at its new original-year counter across the 100% to 50% boundary', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], restWeekdays: [], classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: leaveMonth.person.id, leaveTypeId: types.SICK!, asOf: '2026-05-01', openingDays: '14.00', anchor: '2026-01-01',
    })
    // Give this fixture one conditional schedule that crosses the boundary inside a single
    // condition: day 1–14 pays 100%, day 15–28 pays 50% by medical committee.
    await ownerPool().query(
      `UPDATE leave_tier SET condition_kind = 'medical_committee'
        WHERE leave_type_id = $1 AND sequence = 1`, [types.SICK],
    )
    const prior = await seedLeaveRequestFixture({
      personId: leaveMonth.person.id, contractId: leaveMonth.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-01', to: '2026-05-13', days: '13.00', status: 'requested',
    })
    await createLeaveRequestService().decide(prior.id, {
      note: null, document_key: 'prior-medical-committee-report', condition_kind: 'medical_committee',
    }, { ...APPROVER, legalEntityId: leaveMonth.org.legalEntityId })
    const originalRequest = await seedLeaveRequestFixture({
      personId: leaveMonth.person.id, contractId: leaveMonth.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-14', to: '2026-05-15', days: '2.00', status: 'requested',
    })
    await createLeaveRequestService().decide(originalRequest.id, {
      note: null, document_key: 'medical-committee-report', condition_kind: 'medical_committee',
    }, { ...APPROVER, legalEntityId: leaveMonth.org.legalEntityId })
    const originalTier = await ownerPool().query<{ tier_applied: Array<{ day_counter: number; pct: string }> }>(
      'SELECT tier_applied FROM leave_request WHERE id = $1', [originalRequest.id],
    )
    expect(originalTier.rows[0]?.tier_applied.map(({ day_counter, pct }) => [day_counter, pct])).toEqual([
      [14, '100.00'], [15, '50.00'],
    ])
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [14],
      personId: leaveMonth.person.id, org: leaveMonth.org, departmentId: leaveMonth.department.id,
      jobTitleId: leaveMonth.lookups.jobTitleIds[1], restWeekdays: [], classify: false,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const { agent: proposer } = await app.asStaff()
    const { agent: approver } = await app.asStaff()
    const proposed = await proposer.post(`/api/leave-requests/${originalRequest.id}/corrections`).send({
      kind: 'replace', ranges: [{ from_date: '2026-05-15', to_date: '2026-05-15' }],
      reason_code_id: reasonCodeId, note: 'عمل الموظف في يوم الحضور المثبت',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const correctionId = proposed.body.correction.id as string
    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'أعيد حساب الشرائح' })
    expect(decided.status, decided.text).toBe(200)
    const replacement = await ownerPool().query<{ id: string; tier_applied: Array<{ day_counter: number; pct: string }>; entitlement_days_taken: string; unpaid_days: string }>(
      `SELECT id, tier_applied, entitlement_days_taken::text, unpaid_days::text
         FROM leave_request WHERE supersedes_leave_request_id = $1`, [originalRequest.id],
    )
    expect(replacement.rows[0]?.tier_applied.map(({ day_counter, pct }) => [day_counter, pct])).toEqual([[14, '100.00']])
    expect(replacement.rows[0]).toMatchObject({ entitlement_days_taken: '1.00', unpaid_days: '0.00' })
    const ledger = await ownerPool().query<{ taken: string; unpaid_days: string; unpaid_days_reversed: string }>(
      `SELECT COALESCE(SUM(taken), 0)::text AS taken,
              COALESCE(SUM(unpaid_days), 0)::text AS unpaid_days,
              COALESCE(SUM(unpaid_days_reversed), 0)::text AS unpaid_days_reversed
         FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2`,
      [leaveMonth.person.id, types.SICK],
    )
    expect(ledger.rows[0]).toEqual({ taken: '14.00', unpaid_days: '0.00', unpaid_days_reversed: '0.00' })
    expect(attendanceMonth.contract.id).toBeTruthy()
  })

  it('fully cancels bereavement with one linked direct-grant reversal after all working dates were attended', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], restWeekdays: [], classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: leaveMonth.person.id, contractId: leaveMonth.contract.id, leaveTypeId: types.BEREAVEMENT!,
      from: '2026-05-11', to: '2026-05-13', days: '3.00', status: 'requested', documentKey: 'bereavement-document',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: 'bereavement-document', condition_kind: null,
    }, { ...APPROVER, legalEntityId: leaveMonth.org.legalEntityId })
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [11, 12, 13],
      personId: leaveMonth.person.id, org: leaveMonth.org, departmentId: leaveMonth.department.id,
      jobTitleId: leaveMonth.lookups.jobTitleIds[1], restWeekdays: [], classify: false,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const { agent: proposer } = await app.asStaff()
    const { agent: approver } = await app.asStaff()
    const proposed = await proposer.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'cancel', ranges: [], reason_code_id: reasonCodeId, note: 'عمل الموظف في الأيام المسجلة',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const correctionId = proposed.body.correction.id as string
    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم إلغاء الإجازة بالكامل' })
    expect(decided.status, decided.text).toBe(200)
    const ledger = await ownerPool().query<{
      taken: string; adjusted: string; correction_movements: number; reversal_links: number
    }>(
      `SELECT COALESCE(SUM(taken), 0)::text AS taken, COALESCE(SUM(adjusted), 0)::text AS adjusted,
              COUNT(*) FILTER (WHERE leave_correction_id = $3)::int AS correction_movements,
              COUNT(*) FILTER (WHERE leave_correction_id = $3 AND reverses_leave_balance_id IS NOT NULL)::int AS reversal_links
         FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2`,
      [leaveMonth.person.id, types.BEREAVEMENT, correctionId],
    )
    expect(ledger.rows[0]).toEqual({ taken: '0.00', adjusted: '0.00', correction_movements: 2, reversal_links: 2 })
    expect(attendanceMonth.contract.id).toBeTruthy()
  })
})
