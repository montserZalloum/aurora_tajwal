import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAccountingPeriodService, createLeaveRequestService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import {
  LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND,
  SICK_LEAVE_ATTENDANCE_CONFLICT,
} from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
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
  seedPayrollRunFixture,
  seedPayslipFixture,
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

/** Assert that measured leave-attendance items exist and have all closed after correction. */
async function everyOpenLeaveAttendanceConflictItemForPersonDateIsClosed(
  legalEntityId: string,
  personId: string,
  date: string,
): Promise<void> {
  const { rows } = await ownerPool().query<{ id: string; status: string; leave_type_names_ar: string[] }>(
    `SELECT id, status,
            ARRAY(SELECT jsonb_array_elements_text(evidence->'leave_type_names_ar')) AS leave_type_names_ar
       FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = $2 AND person_id = $3
        AND subject_ref->>'entry_date' = $4`,
    [legalEntityId, LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND, personId, date],
  )
  expect(rows, `the measured annual leave-attendance item for ${date} should remain as history`).not.toHaveLength(0)
  expect(rows.every((row) => row.status === 'resolved'), `all measured leave-attendance items for ${date} should have closed`).toBe(true)
  expect(rows.every((row) => row.leave_type_names_ar.includes('إجازة سنوية'))).toBe(true)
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

  it('marks a completed payment stale after correction, then allows a fresh sequence to freeze', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], ssEnrolled: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-12', to: '2026-05-14', days: '3.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const oldRun = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: oldRun.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const proposer = await app.asStaff()
    const approver = await app.asStaff()
    const proposal = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'replace', ranges: [{ from_date: '2026-05-13', to_date: '2026-05-14' }],
      reason_code_id: reasonCodeId, note: 'عمل الموظف في يوم الحضور المثبت',
    })
    expect(proposal.status, proposal.text).toBe(200)
    const correctionId = String(proposal.body.correction.id)
    const approvedCorrection = await approver.agent.post(`/api/leave-corrections/${correctionId}/approve`)
      .send({ decision_note: 'تم التحقق من الحضور' })
    expect(approvedCorrection.status, approvedCorrection.text).toBe(200)

    const events = await ownerPool().query<{
      source_kind: string; source_table: string; source_id: string; operation: string; actor_id: string | null; changed_from: string; changed_to: string
    }>(
      `SELECT source_kind, source_table, source_id, operation, actor_id, changed_from::text, changed_to::text
         FROM payroll_run_input_change_event
        WHERE payroll_run_id = $1`, [oldRun.id],
    )
    expect(events.rows).toEqual([{
      source_kind: 'leave_correction', source_table: 'leave_correction', source_id: correctionId, operation: 'replace',
      actor_id: approver.userAccountId, changed_from: '2026-05-12', changed_to: '2026-05-12',
    }])

    const payroll = createPayrollRunService()
    await expect(payroll.freeze(oldRun.id, { reason: 'تجميد نسخة الدفع' }, {
      ...APPROVER, actorId: proposer.userAccountId, legalEntityId: month.org.legalEntityId,
    })).rejects.toMatchObject({ details: { reason: 'payroll_run_stale_leave_correction', run_id: oldRun.id } })

    await seedTaxBracketsFixture()
    await approveAttendanceDaysFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    await drainClassificationRequests()
    const freshRun = await payroll.start({ accounting_period_id: period.id, version_kind: 'payment' }, {
      ...APPROVER, actorId: proposer.userAccountId, legalEntityId: month.org.legalEntityId,
    })
    const freshness = await ownerPool().query<{ input_change_at: Date | null; status: string; halt_reasons: unknown }>(
      'SELECT input_change_at, status, halt_reasons FROM payroll_run WHERE id = $1', [freshRun.run_id],
    )
    expect(freshness.rows[0], JSON.stringify(freshness.rows[0])).toMatchObject({ input_change_at: null, status: 'completed' })
    const freshLines = await ownerPool().query<{ line_type: string; quantity_seconds: string; amount: string }>(
      `SELECT l.line_type, SUM(l.quantity_seconds)::text AS quantity_seconds, SUM(l.amount)::text AS amount
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type IN ('basic', 'leave_pay')
        GROUP BY l.line_type ORDER BY l.line_type`, [freshRun.run_id, month.person.id],
    )
    expect(freshLines.rows).toEqual([
      // BR-6a/BR-7: 1 worked + 2 leave days qualify 3/26; 40 rest hours × 3/26 = 4.6154h,
      // so (8 + 4.6154) × 600/248 = 30.5210 basic + paid-rest JOD.
      { line_type: 'basic', quantity_seconds: '28800', amount: '30.5210' },
      // Two retained annual days at 100%: 600 / 31 × 2 = 38.7097.
      { line_type: 'leave_pay', quantity_seconds: '57600', amount: '38.7097' },
    ])
    await expect(payroll.freeze(freshRun.run_id, { reason: 'تجميد النسخة المعاد احتسابها' }, {
      ...APPROVER, actorId: proposer.userAccountId, legalEntityId: month.org.legalEntityId,
    })).resolves.toMatchObject({ run_id: freshRun.run_id, frozen: true, status: 'frozen' })
  })

  it('replaces worked annual dates while preserving attendance and the original approval history', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [],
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
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const predecessor = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: predecessor.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [18, 20],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1],
    })
    await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    const { agent: proposer, userAccountId: proposerId } = await app.asStaff()
    const { agent: approver, userAccountId: approverId } = await app.asStaff()
    const openAttendanceConflicts = await ownerPool().query<{ entry_date: string; leave_type_names_ar: string[] }>(
      `SELECT subject_ref->>'entry_date' AS entry_date,
              ARRAY(SELECT jsonb_array_elements_text(evidence->'leave_type_names_ar')) AS leave_type_names_ar
         FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = $2 AND person_id = $3 AND status <> 'resolved'
          AND subject_ref->>'entry_date' = ANY($4::text[]) ORDER BY entry_date`,
      [month.org.legalEntityId, LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND, month.person.id, ['2026-05-18', '2026-05-20']],
    )
    expect(openAttendanceConflicts.rows.map(({ entry_date }) => entry_date)).toEqual(['2026-05-18', '2026-05-20'])
    expect(openAttendanceConflicts.rows.every(({ leave_type_names_ar }) => leave_type_names_ar.includes('إجازة سنوية'))).toBe(true)
    await expect(createPayrollRunService().freeze(predecessor.id, { reason: 'تجميد نسخة الدفع' }, {
      ...APPROVER, actorId: proposerId, legalEntityId: month.org.legalEntityId,
    })).rejects.toBeTruthy()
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

    const predecessorEvents = await ownerPool().query<{
      source_table: string; source_id: string; operation: string; employment_contract_id: string; changed_from: string; changed_to: string
    }>(
      `SELECT source_table, source_id, operation, employment_contract_id,
              changed_from::text, changed_to::text FROM payroll_run_input_change_event
        WHERE payroll_run_id = $1 ORDER BY employment_contract_id`, [predecessor.id],
    )
    expect(predecessorEvents.rows).toEqual([month.contract.id, attendanceMonth.contract.id].toSorted().map((employment_contract_id) => ({
      source_table: 'leave_correction', source_id: correctionId, operation: 'replace', employment_contract_id,
      changed_from: '2026-05-18', changed_to: '2026-05-20',
    })))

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
      // BR-6a/BR-7: 2 worked days of 26 qualify 2/26; 40 rest hours × 2/26 = 3.0769 h,
      // so (16 + 3.0769) × 300/248 = 23.0769 JOD basic + paid rest.
      expect.objectContaining({ employment_contract_id: attendanceMonth.contract.id, line_type: 'basic', quantity_seconds: '57600', amount: '23.0769' }),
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

  it('corrects only worked February dates when the retained January leave is in a closed month', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({
      period: '2026-01', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], ssEnrolled: false,
    })
    await seedLeaveBalanceFixture({
      personId: leaveMonth.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-01-01', openingDays: '10.00', anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: leaveMonth.person.id, contractId: leaveMonth.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-01-28', to: '2026-02-03', days: '7.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: leaveMonth.org.legalEntityId })
    const balanceBeforeCorrection = await ownerPool().query<{ available: string }>(
      `SELECT COALESCE(SUM(available), 0)::text AS available FROM leave_balance
        WHERE person_id = $1 AND leave_type_id = $2`, [leaveMonth.person.id, types.ANNUAL],
    )
    expect(balanceBeforeCorrection.rows[0]?.available).toBe('3.00')
    const originalTier = await ownerPool().query<{ tier_applied: Array<Record<string, unknown>> }>(
      'SELECT tier_applied FROM leave_request WHERE id = $1', [request.id],
    )
    const january = await seedAccountingPeriodFixture({
      departmentId: leaveMonth.department.id, yearMonth: '2026-01', status: 'closed',
    })
    const february = await seedAccountingPeriodFixture({ departmentId: leaveMonth.department.id, yearMonth: '2026-02' })
    const januaryRun = await seedPayrollRunFixture({
      accountingPeriodId: january.id, versionKind: 'payment', status: 'frozen',
    })
    const beforeJanuary = await ownerPool().query<{ status: string; closed_at: string | null; reopened_count: number }>(
      'SELECT status, closed_at::text, reopened_count FROM accounting_period WHERE id = $1', [january.id],
    )
    const beforeRun = await ownerPool().query<{
      status: string; frozen: boolean; input_change_at: string | null; allowance_stale_at: string | null
    }>(
      'SELECT status, frozen, input_change_at::text, allowance_stale_at::text FROM payroll_run WHERE id = $1', [januaryRun.id],
    )
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-02', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [2],
      contractId: leaveMonth.contract.id, personId: leaveMonth.person.id, org: leaveMonth.org,
      departmentId: leaveMonth.department.id, jobTitleId: leaveMonth.lookups.jobTitleIds[1], ssEnrolled: false,
    })
    await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: leaveMonth.org.legalEntityId, personIds: [leaveMonth.person.id],
      fromDate: '2026-02-02', toDate: '2026-02-02',
    }))
    const conflict = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM review_queue_item WHERE legal_entity_id = $1 AND kind = $2
         AND person_id = $3 AND subject_ref->>'entry_date' = '2026-02-02'`,
      [leaveMonth.org.legalEntityId, LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND, leaveMonth.person.id],
    )
    expect(conflict.rows).toHaveLength(1)
    expect(conflict.rows[0]?.status).toBe('open')

    const { agent: proposer } = await app.asStaff()
    const { agent: approver } = await app.asStaff()
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const proposal = await proposer.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'replace',
      ranges: [
        { from_date: '2026-01-28', to_date: '2026-02-01' },
        { from_date: '2026-02-03', to_date: '2026-02-03' },
      ],
      reason_code_id: reasonCodeId,
      note: 'عمل الموظف في اليوم المثبت بالحضور',
    })
    expect(proposal.status, proposal.text).toBe(200)
    const correctionId = proposal.body.correction.id as string
    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`)
      .send({ decision_note: 'تم التحقق من حضور 2 فبراير' })
    expect(decided.status, decided.text).toBe(200)
    expect(decided.body.correction.motivating_queue_items).toEqual([expect.objectContaining({
      review_queue_item_id: conflict.rows[0]!.id, date: '2026-02-02', status: 'resolved',
    })])

    const replacement = await ownerPool().query<{
      from_date: string; to_date: string; tier_applied: Array<Record<string, unknown>>
    }>(
      `SELECT from_date::text, to_date::text, tier_applied FROM leave_request
        WHERE supersedes_leave_request_id = $1 ORDER BY from_date`, [request.id],
    )
    expect(replacement.rows.map(({ from_date, to_date }) => [from_date, to_date])).toEqual([
      ['2026-01-28', '2026-02-01'], ['2026-02-03', '2026-02-03'],
    ])
    expect(replacement.rows[0]?.tier_applied.slice(0, 4)).toEqual(originalTier.rows[0]?.tier_applied.slice(0, 4))
    const balance = await ownerPool().query<{ available: string }>(
      `SELECT COALESCE(SUM(available), 0)::text AS available FROM leave_balance
        WHERE person_id = $1 AND leave_type_id = $2`, [leaveMonth.person.id, types.ANNUAL],
    )
    expect(balance.rows[0]?.available).toBe('4.00')
    expect(Number(balance.rows[0]?.available) - Number(balanceBeforeCorrection.rows[0]?.available)).toBe(1)

    const afterJanuary = await ownerPool().query(
      'SELECT status, closed_at::text, reopened_count FROM accounting_period WHERE id = $1', [january.id],
    )
    const afterRun = await ownerPool().query(
      'SELECT status, frozen, input_change_at::text, allowance_stale_at::text FROM payroll_run WHERE id = $1', [januaryRun.id],
    )
    const januaryEvents = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM payroll_run_input_change_event WHERE payroll_run_id = $1', [januaryRun.id],
    )
    expect(afterJanuary.rows).toEqual(beforeJanuary.rows)
    expect(afterRun.rows).toEqual(beforeRun.rows)
    expect(januaryEvents.rows[0]?.count).toBe('0')

    const februaryBlockers = await proposer.get(`/api/payroll/periods/${february.id}/close-blockers`)
    expect(februaryBlockers.status, februaryBlockers.text).toBe(200)
    expect(februaryBlockers.body.items).not.toContainEqual(expect.objectContaining({
      kind: LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND,
      queue_item_id: conflict.rows[0]!.id,
    }))
    expect(attendanceMonth.contract.id).toBeTruthy()
  })

  it('holds a measured sick conflict, then pays the worked day and retained sick days after correction', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], ssEnrolled: false,
    })
    await seedLeaveBalanceFixture({
      personId: leaveMonth.person.id, leaveTypeId: types.SICK!, asOf: '2026-05-01', openingDays: '14.00', anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: leaveMonth.person.id, contractId: leaveMonth.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-11', to: '2026-05-14', days: '4.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: leaveMonth.org.legalEntityId })
    const period = await seedAccountingPeriodFixture({ departmentId: leaveMonth.department.id, yearMonth: '2026-05' })
    const predecessor = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: predecessor.id, personId: leaveMonth.person.id, contractId: leaveMonth.contract.id,
      periodRef: '2026-05', gross: '80.0000', deductions: '0.0000', net: '80.0000',
    })
    const attendanceMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
      contractId: leaveMonth.contract.id, personId: leaveMonth.person.id, org: leaveMonth.org,
    })
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: leaveMonth.org.legalEntityId, personIds: [leaveMonth.person.id],
    }))
    expect(measured.get(leaveMonth.person.id)).toHaveLength(1)
    const openItem = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE legal_entity_id = $1 AND kind = $2 AND person_id = $3
         AND status <> 'resolved' AND subject_ref->>'entry_date' = '2026-05-12'`,
      [leaveMonth.org.legalEntityId, SICK_LEAVE_ATTENDANCE_CONFLICT, leaveMonth.person.id],
    )
    expect(openItem.rows).toHaveLength(1)
    const { agent: proposer, userAccountId: proposerId } = await app.asStaff()
    await expect(createPayrollRunService().freeze(predecessor.id, { reason: 'تجميد نسخة الدفع' }, {
      ...APPROVER, actorId: proposerId, legalEntityId: leaveMonth.org.legalEntityId,
    })).rejects.toMatchObject({ code: 'SickLeaveAttendanceConflict' })
    const beforeAttendance = await ownerPool().query(
      `SELECT id, employment_contract_id, entry_date::text, payable_seconds, device_seconds,
              source_flag, punch_pair_id, voided_by_reattribution
         FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'`,
      [attendanceMonth.contract.id],
    )
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const { agent: approver, userAccountId: approverId } = await app.asStaff()
    const proposed = await proposer.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'replace', ranges: [
        { from_date: '2026-05-11', to_date: '2026-05-11' },
        { from_date: '2026-05-13', to_date: '2026-05-14' },
      ],
      reason_code_id: reasonCodeId, note: 'عمل الموظف خلال الإجازة',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const correctionId = proposed.body.correction.id as string
    expect(proposed.body.correction.motivating_queue_items).toEqual([expect.objectContaining({
      review_queue_item_id: openItem.rows[0]!.id,
      date: '2026-05-12',
      kind: LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND,
      status: 'open',
    })])
    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تمت المطابقة' })
    expect(decided.status, decided.text).toBe(200)
    expect(decided.body.correction.motivating_queue_items).toEqual([expect.objectContaining({
      review_queue_item_id: openItem.rows[0]!.id,
      date: '2026-05-12',
      status: 'resolved',
    })])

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
    const afterAttendance = await ownerPool().query(
      `SELECT id, employment_contract_id, entry_date::text, payable_seconds, device_seconds,
              source_flag, punch_pair_id, voided_by_reattribution
         FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'`,
      [attendanceMonth.contract.id],
    )
    expect(afterAttendance.rows).toEqual(beforeAttendance.rows)
    await drainClassificationRequests()
    const workedFacts = await attendanceDayFacts(factsScope(leaveMonth), {
      employmentContractIds: [leaveMonth.contract.id], from: '2026-05-11', to: '2026-05-14',
    })
    expect(workedFacts.map(({ date, status }) => [date, status])).toEqual([
      ['2026-05-11', 'leave'], ['2026-05-12', 'present'], ['2026-05-13', 'leave'], ['2026-05-14', 'leave'],
    ])
    const unassessed = await attendanceDayFactsForUnassessedDayGaps(
      factsScope(leaveMonth),
      { employmentContractIds: [leaveMonth.contract.id], from: '2026-05-11', to: '2026-05-14' },
      new Map(),
    )
    expect(unassessed).toEqual([])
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

    const payroll = createPayrollRunService()
    await seedTaxBracketsFixture()
    await approveAttendanceDaysFixture({ departmentId: leaveMonth.department.id, yearMonth: '2026-05' })
    const run = await payroll.start({ accounting_period_id: period.id, version_kind: 'payment' }, {
      ...APPROVER, actorId: proposerId, legalEntityId: leaveMonth.org.legalEntityId,
    })
    const priced = await ownerPool().query<{ line_type: string; quantity_seconds: string; amount: string }>(
      `SELECT l.line_type, SUM(l.quantity_seconds)::text AS quantity_seconds, SUM(l.amount)::text AS amount
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type IN ('basic', 'leave_pay')
        GROUP BY l.line_type ORDER BY l.line_type`, [run.run_id, leaveMonth.person.id],
    )
    expect(priced.rows).toEqual([
      // BR-6a/BR-7: 1 worked + 3 retained paid-sick days qualify 4/26; 40 × 4/26 = 6.1538 rest hours.
      // (8 + 6.1538) × 600/248 = 34.2431 JOD basic + paid rest.
      { line_type: 'basic', quantity_seconds: '28800', amount: '34.2431' },
      // PD-765/BR-10b: three retained 100% 8h days × 600/248 = 58.0645 JOD.
      { line_type: 'leave_pay', quantity_seconds: '86400', amount: '58.0645' },
    ])
    const ledgerRunEvent = await ownerPool().query<{ source_table: string; source_id: string; actor_id: string | null }>(
      `SELECT source_table, source_id, actor_id FROM payroll_run_input_change_event WHERE payroll_run_id = $1`, [predecessor.id],
    )
    expect(ledgerRunEvent.rows).toEqual([{
      source_table: 'leave_correction', source_id: correctionId, actor_id: approverId,
    }])
    await expect(payroll.freeze(run.run_id, { reason: 'تجميد النسخة بعد التصحيح' }, {
      ...APPROVER, actorId: proposerId, legalEntityId: leaveMonth.org.legalEntityId,
    })).resolves.toMatchObject({ run_id: run.run_id, frozen: true, status: 'frozen' })
    await seedDisbursementFixture({ personId: leaveMonth.person.id, bankId: leaveMonth.lookups.bankIds[0]! })
    const assembled = await proposer.post('/api/settlements').send({ period: '2026-05', person_id: leaveMonth.person.id })
    expect(assembled.status, assembled.text).toBe(201)
    const settled = await proposer.post(`/api/settlements/${String(assembled.body.settlement.id)}/settle`).send()
    expect(settled.status, settled.text).toBe(201)
    const paymentFile = await proposer.post('/api/payments/files').send({ scope: '2026-05', channel: 'bank' })
    expect(paymentFile.status, paymentFile.text).toBe(201)
    const close = createAccountingPeriodService()
    const closeContext = { ...APPROVER, actorId: proposerId, legalEntityId: leaveMonth.org.legalEntityId }
    await expect(close.proposeClose(period.id, { reason_code_id: null, note: null }, closeContext))
      .resolves.toMatchObject({ status: 'proposed' })
    await expect(close.approveClose(period.id, { reason_code_id: null, note: null }, {
      ...closeContext, actorId: approverId,
    })).resolves.toMatchObject({ status: 'closed' })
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

  it('previews and records later approved sick requests whose tier position shifts, without rewriting their snapshot', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], restWeekdays: [], classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: types.SICK!, asOf: '2026-05-01', openingDays: '20.00', anchor: '2026-01-01',
    })
    await ownerPool().query(
      `UPDATE leave_tier SET condition_kind = 'medical_committee'
        WHERE leave_type_id = $1 AND sequence = 1`, [types.SICK],
    )
    const prior = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-01', to: '2026-05-13', days: '13.00', status: 'requested',
    })
    const originalApprover = { ...APPROVER, legalEntityId: month.org.legalEntityId }
    await createLeaveRequestService().decide(prior.id, {
      note: null, document_key: 'prior-medical-committee-report', condition_kind: 'medical_committee',
    }, originalApprover)
    const worked = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-14', to: '2026-05-14', days: '1.00', status: 'requested',
    })
    const later = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-15', to: '2026-05-15', days: '1.00', status: 'requested',
    })
    await createLeaveRequestService().decide(worked.id, {
      note: null, document_key: 'medical-committee-report', condition_kind: 'medical_committee',
    }, originalApprover)
    await createLeaveRequestService().decide(later.id, {
      note: null, document_key: 'medical-committee-report', condition_kind: 'medical_committee',
    }, originalApprover)
    const beforeLater = await ownerPool().query<{ tier_applied: Array<{ day_counter: number; pct: string }> }>(
      'SELECT tier_applied FROM leave_request WHERE id = $1', [later.id],
    )
    expect(beforeLater.rows[0]?.tier_applied.map(({ day_counter, pct }) => [day_counter, pct])).toEqual([[15, '50.00']])
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [14],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1], restWeekdays: [], classify: false,
    })

    const { agent: proposer } = await app.asStaff()
    const { agent: approver } = await app.asStaff()
    const preview = await proposer.get(`/api/leave-requests/${worked.id}/correction-preview?kind=cancel`)
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.later_tier_impacts).toEqual([{
      request_id: later.id, from_date: '2026-05-15', to_date: '2026-05-15',
      old_day_index_from: 15, old_day_index_to: 15,
      new_day_index_from: 14, new_day_index_to: 14,
      percentage_would_change: true,
    }])
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const proposed = await proposer.post(`/api/leave-requests/${worked.id}/corrections`).send({
      kind: 'cancel', ranges: [], reason_code_id: reasonCodeId, note: 'عمل الموظف في اليوم المثبت بالحضور',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const correctionId = proposed.body.correction.id as string
    const decided = await approver.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: null })
    expect(decided.status, decided.text).toBe(200)
    expect(decided.body.correction.later_tier_impacts).toEqual(preview.body.later_tier_impacts)
    const audit = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'leave_correction' AND entity_id = $1 AND action = 'approve'`,
      [correctionId],
    )
    expect(audit.rows[0]?.after.later_tier_impacts).toEqual(preview.body.later_tier_impacts)
    const afterLater = await ownerPool().query<{ tier_applied: Array<{ day_counter: number; pct: string }> }>(
      'SELECT tier_applied FROM leave_request WHERE id = $1', [later.id],
    )
    expect(afterLater.rows).toEqual(beforeLater.rows)
  })

  it('keeps a current contract-year balance anchor after reversing a prior-year sick approval', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], restWeekdays: [], classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: types.SICK!, asOf: '2025-06-01', openingDays: '8.00', anchor: '2025-06-01',
    })
    const original = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-05-11', to: '2026-05-12', days: '2.00', status: 'requested',
    })
    await createLeaveRequestService().decide(original.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
    await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: types.SICK!, asOf: '2026-06-01', openingDays: '10.00', anchor: '2026-06-01',
    })
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1], restWeekdays: [], classify: false,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const { agent: proposer } = await app.asStaff()
    const { agent: approver } = await app.asStaff()
    const proposed = await proposer.post(`/api/leave-requests/${original.id}/corrections`).send({
      kind: 'replace', ranges: [{ from_date: '2026-05-11', to_date: '2026-05-11' }],
      reason_code_id: reasonCodeId, note: 'عمل الموظف في اليوم المثبت بالحضور',
    })
    expect(proposed.status, proposed.text).toBe(200)
    const decided = await approver.post(`/api/leave-corrections/${String(proposed.body.correction.id)}/approve`).send({ decision_note: null })
    expect(decided.status, decided.text).toBe(200)
    const reversal = await ownerPool().query<{ as_of: string; contract_year_anchor: string }>(
      `SELECT as_of::text, contract_year_anchor::text FROM leave_balance
        WHERE leave_correction_id = $1 AND reverses_leave_balance_id IS NOT NULL`, [proposed.body.correction.id],
    )
    expect(reversal.rows).toEqual([{ as_of: '2026-10-18', contract_year_anchor: '2025-06-01' }])

    const currentRequest = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-10-20', to: '2026-10-20', days: '1.00', status: 'requested',
    })
    const currentApproval = await createLeaveRequestService().decide(currentRequest.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
    const currentLedger = await ownerPool().query(
      `SELECT as_of::text, opening_days::text, taken::text, adjusted::text, source,
              contract_year_anchor::text, leave_correction_id, reverses_leave_balance_id
         FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2 ORDER BY as_of, created_at, id`,
      [month.person.id, types.SICK],
    )
    expect(currentApproval.request.entitlement_days_taken, JSON.stringify({ request: currentApproval.request, ledger: currentLedger.rows })).toBe('1.00')
    expect(currentApproval.request.unpaid_days).toBe('0.00')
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
