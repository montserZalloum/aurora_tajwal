import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLeaveCorrectionService, createLeaveRequestService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedContractFixture, seedDisbursementFixture } from '../../fixtures/p1/index.js'
import {
  approveAttendanceDaysFixture,
  seedAccountingPeriodFixture,
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { drainClassificationRequests } from '../../../src/operations/classification/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const APPROVER: WriteContext = {
  actorId: 'GDP-CORRECT-VALIDATION-APPROVER',
  actorRole: 'hr',
  realm: 'staff',
  requestId: 'GDP-CORRECT-VALIDATION-APPROVAL',
}

async function approvedAnnual(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>, annualId: string, from: string, to: string) {
  const request = await seedLeaveRequestFixture({
    personId: month.person.id,
    contractId: month.contract.id,
    leaveTypeId: annualId,
    from,
    to,
    days: `${(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1}.00`,
    status: 'requested',
  })
  await createLeaveRequestService().decide(request.id, {
    note: null,
    document_key: null,
    condition_kind: null,
  }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
  return request
}

async function reasonCode() {
  return seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
}

function correctionBody(reasonCodeId: string, ranges: Array<{ from_date: string; to_date: string }> = []) {
  return { kind: ranges.length ? 'replace' : 'cancel', ranges, reason_code_id: reasonCodeId, note: 'عمل الموظف خلال الإجازة' }
}

describe('P-5 · controlled leave-correction refusals and serialization', () => {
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

  it('marks a frozen open-month payment outdated and requires a fresh frozen sequence before close', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], ssEnrolled: false,
    })
    await seedLeaveBalanceFixture({ personId: leaveMonth.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const request = await approvedAnnual(leaveMonth, types.ANNUAL!, '2026-05-12', '2026-05-14')
    const period = await seedAccountingPeriodFixture({ departmentId: leaveMonth.department.id, yearMonth: '2026-05' })
    const initial = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: initial.id, personId: leaveMonth.person.id, contractId: leaveMonth.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    const proposer = await app.asStaff()
    const payroll = createPayrollRunService()
    await payroll.freeze(initial.id, { reason: 'تجميد نسخة الدفع قبل تسجيل الحضور' }, {
      ...APPROVER, actorId: proposer.userAccountId, legalEntityId: leaveMonth.org.legalEntityId,
    })

    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
      contractId: leaveMonth.contract.id, personId: leaveMonth.person.id, org: leaveMonth.org,
    })
    const reasonCodeId = await reasonCode()
    const proposal = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send(
      correctionBody(reasonCodeId, [{ from_date: '2026-05-13', to_date: '2026-05-14' }]),
    )
    expect(proposal.status, proposal.text).toBe(200)
    const correctionId = String(proposal.body.correction.id)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق من الحضور' })
    expect(approved.status, approved.text).toBe(200)

    const marked = await ownerPool().query<{ frozen: boolean; input_change_at: Date | null }>(
      'SELECT frozen, input_change_at FROM payroll_run WHERE id = $1', [initial.id],
    )
    expect(marked.rows[0]).toMatchObject({ frozen: true })
    expect(marked.rows[0]?.input_change_at).not.toBeNull()
    const events = await ownerPool().query<{
      source_kind: string; source_table: string; source_id: string; operation: string; actor_id: string | null; changed_from: string; changed_to: string
    }>(
      `SELECT source_kind, source_table, source_id, operation, actor_id, changed_from::text, changed_to::text
         FROM payroll_run_input_change_event WHERE payroll_run_id = $1`, [initial.id],
    )
    expect(events.rows).toEqual([{
      source_kind: 'leave_correction', source_table: 'leave_correction', source_id: correctionId, operation: 'replace',
      actor_id: checker.userAccountId, changed_from: '2026-05-12', changed_to: '2026-05-12',
    }])

    const blocked = await proposer.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(blocked.status, blocked.text).toBe(409)
    expect(blocked.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: initial.id })

    await seedTaxBracketsFixture()
    await approveAttendanceDaysFixture({ departmentId: leaveMonth.department.id, yearMonth: '2026-05' })
    await drainClassificationRequests()
    const fresh = await payroll.start({ accounting_period_id: period.id, version_kind: 'payment' }, {
      ...APPROVER, actorId: proposer.userAccountId, legalEntityId: leaveMonth.org.legalEntityId,
    })
    const freshState = await ownerPool().query<{ status: string; halt_reasons: unknown }>(
      'SELECT status, halt_reasons FROM payroll_run WHERE id = $1', [fresh.run_id],
    )
    expect(freshState.rows[0], JSON.stringify(freshState.rows[0])).toMatchObject({ status: 'completed' })
    await payroll.freeze(fresh.run_id, { reason: 'تجميد النسخة المعاد احتسابها' }, {
      ...APPROVER, actorId: proposer.userAccountId, legalEntityId: leaveMonth.org.legalEntityId,
    })
    await seedDisbursementFixture({ personId: leaveMonth.person.id, bankId: leaveMonth.lookups.bankIds[0]! })
    const assembled = await proposer.agent.post('/api/settlements').send({ period: '2026-05', person_id: leaveMonth.person.id })
    expect(assembled.status, assembled.text).toBe(201)
    const settled = await proposer.agent.post(`/api/settlements/${String(assembled.body.settlement.id)}/settle`).send()
    expect(settled.status, settled.text).toBe(201)
    const paymentFile = await proposer.agent.post('/api/payments/files').send({ scope: '2026-05', channel: 'bank' })
    expect(paymentFile.status, paymentFile.text).toBe(201)
    const close = await proposer.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(close.status, close.text).toBe(200)
    const differentActor = await app.asStaff()
    const approvedClose = await differentActor.agent.post(`/api/payroll/periods/${period.id}/approve-close`).send({})
    expect(approvedClose.status, approvedClose.text).toBe(200)
  })

  it('requires the proposer permission and both the reason code and a non-empty note', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    await seedLeaveBalanceFixture({ personId: month.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-12', '2026-05-12')
    const noPermission = await app.asStaffWith(['payroll.leave.read'])
    const denied = await noPermission.agent.post(`/api/leave-requests/${request.id}/corrections`).send(correctionBody('unused'))
    expect(denied.status, denied.text).toBe(403)

    const proposer = await app.asStaff()
    const missingReason = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'cancel', ranges: [], note: 'عمل الموظف خلال الإجازة',
    })
    expect(missingReason.status, missingReason.text).toBe(422)
    const reasonCodeId = await reasonCode()
    const missingNote = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'cancel', ranges: [], reason_code_id: reasonCodeId, note: '   ',
    })
    expect(missingNote.status, missingNote.text).toBe(422)
    const { rows } = await ownerPool().query('SELECT id FROM leave_correction WHERE original_leave_request_id = $1', [request.id])
    expect(rows).toEqual([])
  })

  it('requires the correction approver permission and refuses corrections of a non-approved request', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    const requested = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.ANNUAL!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const proposer = await app.asStaff()
    const reasonCodeId = await reasonCode()
    const nonApproved = await proposer.agent.post(`/api/leave-requests/${requested.id}/corrections`).send(correctionBody(reasonCodeId))
    expect(nonApproved.status, nonApproved.text).toBe(409)

    const approved = await approvedAnnual(month, types.ANNUAL!, '2026-05-14', '2026-05-14')
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [14],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1],
    })
    const created = await proposer.agent.post(`/api/leave-requests/${approved.id}/corrections`).send(correctionBody(reasonCodeId))
    expect(created.status, created.text).toBe(200)
    const correctionId = created.body.correction.id as string
    const noApproverPermission = await app.asStaffWith(['payroll.leave.correct'])
    const denied = await noApproverPermission.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق' })
    expect(denied.status, denied.text).toBe(403)
  })

  it('rejects replacement ranges outside the original and ranges retaining attended dates', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    await seedLeaveBalanceFixture({ personId: leaveMonth.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const outsideRequest = await approvedAnnual(leaveMonth, types.ANNUAL!, '2026-05-12', '2026-05-13')
    // Both approvals precede attendance, which this case adds to test correction-range refusals.
    const retainedRequest = await approvedAnnual(leaveMonth, types.ANNUAL!, '2026-05-11', '2026-05-13')
    const attendance = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12, 13],
      personId: leaveMonth.person.id, org: leaveMonth.org, departmentId: leaveMonth.department.id,
      jobTitleId: leaveMonth.lookups.jobTitleIds[1],
    })
    const proposer = await app.asStaff()
    const reasonCodeId = await reasonCode()
    const outside = await proposer.agent.post(`/api/leave-requests/${outsideRequest.id}/corrections`).send(
      correctionBody(reasonCodeId, [{ from_date: '2026-05-11', to_date: '2026-05-13' }]),
    )
    expect(outside.status, outside.text).toBe(422)

    const retained = await proposer.agent.post(`/api/leave-requests/${retainedRequest.id}/corrections`).send(
      correctionBody(reasonCodeId, [{ from_date: '2026-05-11', to_date: '2026-05-12' }]),
    )
    expect(retained.status, retained.text).toBe(409)
    expect(retained.body.message_en).toContain('positive payroll attendance')
    expect(attendance.contract.id).toBeTruthy()
  })

  it('refuses to remove a working date without attendance even when another removed date is attended', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    await seedLeaveBalanceFixture({ personId: leaveMonth.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const request = await approvedAnnual(leaveMonth, types.ANNUAL!, '2026-05-12', '2026-05-14')
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [14],
      personId: leaveMonth.person.id, org: leaveMonth.org, departmentId: leaveMonth.department.id,
      jobTitleId: leaveMonth.lookups.jobTitleIds[1],
    })
    const proposer = await app.asStaff()
    const response = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send(
      correctionBody(await reasonCode(), [{ from_date: '2026-05-12', to_date: '2026-05-12' }]),
    )
    expect(response.status, response.text).toBe(422)
    expect(response.body.details.unexplained_dates).toContain('2026-05-13')
  })

  it.each(['proposed', 'closed'] as const)('refuses a correction spanning a %s department period with no proposal stored', async (status) => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    await seedLeaveBalanceFixture({ personId: month.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-12', '2026-05-12')
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status })
    const proposer = await app.asStaff()
    const response = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send(correctionBody(await reasonCode()))
    expect(response.status, response.text).toBe(409)
    expect(response.body.message_ar).toContain(status === 'proposed' ? 'مقترح' : 'مقفلة')
    if (status === 'closed') expect(response.body.message_ar).toContain('إعادة فتح')
    expect(response.body.message_ar).not.toContain('PeriodClosed')
    const { rows } = await ownerPool().query('SELECT id FROM leave_correction WHERE original_leave_request_id = $1', [request.id])
    expect(rows).toEqual([])
  })

  it('refuses one correction spanning May and June when June is closed', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-31', '2026-06-02')
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status: 'open' })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'closed' })
    const proposer = await app.asStaff()
    const response = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send(correctionBody(await reasonCode()))
    expect(response.status, response.text).toBe(409)
    expect(response.body.message_ar).toContain('2026-06')
    expect(response.body.message_ar).toContain('إعادة فتح')
    expect(response.body.message_ar).not.toContain('PeriodClosed')
  })

  it('refuses approval when a removed month closes after proposal, before balances or payroll events change', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    await seedLeaveBalanceFixture({ personId: month.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-31', '2026-06-02')
    const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const mayRun = await seedPayrollRunFixture({ accountingPeriodId: may.id, versionKind: 'payment', status: 'completed' })
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [31],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    const proposer = await app.asStaff()
    const reasonCodeId = await reasonCode()
    const proposal = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send(
      correctionBody(reasonCodeId, [{ from_date: '2026-06-01', to_date: '2026-06-02' }]),
    )
    expect(proposal.status, proposal.text).toBe(200)
    const correctionId = String(proposal.body.correction.id)
    const checker = await app.asStaff()
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'closed', proposed_by = $2, proposed_at = now(),
              approved_by = $3, approved_at = now(), closed_at = now()
        WHERE id = $1`,
      [may.id, proposer.userAccountId, checker.userAccountId],
    )

    const movementsBefore = await ownerPool().query<{ count: string; taken: string }>(
      `SELECT count(*)::text AS count, COALESCE(SUM(taken), 0)::text AS taken
         FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2`, [month.person.id, types.ANNUAL],
    )
    const refused = await checker.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'مراجعة بعد إقفال الشهر' })
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.message_ar).toContain('2026-05')
    expect(refused.body.message_ar).toContain('إعادة فتح')

    const state = await ownerPool().query<{ correction_status: string; leave_status: string }>(
      `SELECT lc.status AS correction_status, lr.status AS leave_status
         FROM leave_correction lc JOIN leave_request lr ON lr.id = lc.original_leave_request_id
        WHERE lc.id = $1`, [correctionId],
    )
    expect(state.rows).toEqual([{ correction_status: 'proposed', leave_status: 'approved' }])
    const movementsAfter = await ownerPool().query<{ count: string; taken: string }>(
      `SELECT count(*)::text AS count, COALESCE(SUM(taken), 0)::text AS taken
         FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2`, [month.person.id, types.ANNUAL],
    )
    expect(movementsAfter.rows).toEqual(movementsBefore.rows)
    const events = await ownerPool().query('SELECT id FROM payroll_run_input_change_event WHERE source_id = $1', [correctionId])
    expect(events.rows).toEqual([])
    const runMarker = await ownerPool().query<{ input_change_at: Date | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1', [mayRun.id],
    )
    expect(runMarker.rows[0]?.input_change_at).toBeNull()
  })

  it.each([
    { periodStatus: 'proposed' as const, decision: 'reject' as const, expected: 'rejected' },
    { periodStatus: 'closed' as const, decision: 'withdraw' as const, expected: 'withdrawn' },
  ])('$decision remains available when the department period is $periodStatus', async ({ periodStatus, decision, expected }) => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-12', '2026-05-12')
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    const proposer = await app.asStaff()
    const created = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`)
      .send(correctionBody(await reasonCode()))
    expect(created.status, created.text).toBe(200)
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status: periodStatus })

    const decider = decision === 'withdraw' ? proposer : await app.asStaff()
    const response = await decider.agent.post(`/api/leave-corrections/${String(created.body.correction.id)}/${decision}`)
      .send({ decision_note: null })
    expect(response.status, response.text).toBe(200)
    expect(response.body.correction.status).toBe(expected)
  })

  it('does not return 500 after approval commits if the measured recheck throws', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-12', '2026-05-12')
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    const proposer = await app.asStaff()
    const created = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`)
      .send(correctionBody(await reasonCode()))
    expect(created.status, created.text).toBe(200)
    const correctionId = String(created.body.correction.id)
    const approver = await app.asStaff()
    const recheck = vi.fn(async () => { throw new Error('sweep temporarily unavailable') })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const result = await createLeaveCorrectionService({ remeasureAfterCommit: recheck }).decide(
        correctionId,
        { decision_note: null },
        { ...APPROVER, actorId: approver.userAccountId, legalEntityId: month.org.legalEntityId },
        'approve',
      )
      expect(result.correction.status).toBe('approved')
      expect(recheck).toHaveBeenCalledOnce()
      expect(logged).toHaveBeenCalled()
      const state = await ownerPool().query<{ status: string }>('SELECT status FROM leave_correction WHERE id = $1', [correctionId])
      expect(state.rows).toEqual([{ status: 'approved' }])
    } finally {
      logged.mockRestore()
    }
  })

  it('refuses to propose when the original request debit is not linked', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-12', '2026-05-12')
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    await ownerPool().query(
      `UPDATE leave_balance SET leave_request_id = NULL
        WHERE leave_request_id = $1 AND source = 'request'`, [request.id],
    )
    const proposer = await app.asStaff()
    const response = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`)
      .send(correctionBody(await reasonCode()))
    expect(response.status, response.text).toBe(409)
    expect(response.body.message_ar).toContain('حركة رصيد')
    const rows = await ownerPool().query('SELECT id FROM leave_correction WHERE original_leave_request_id = $1', [request.id])
    expect(rows.rows).toEqual([])
  })

  it('can correct an approved replacement using that replacement request debit', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    await seedLeaveBalanceFixture({ personId: month.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const original = await approvedAnnual(month, types.ANNUAL!, '2026-05-11', '2026-05-13')
    const firstAttendance = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    const firstProposer = await app.asStaff()
    const firstProposal = await firstProposer.agent.post(`/api/leave-requests/${original.id}/corrections`)
      .send(correctionBody(await reasonCode(), [
        { from_date: '2026-05-11', to_date: '2026-05-11' },
        { from_date: '2026-05-13', to_date: '2026-05-13' },
      ]))
    expect(firstProposal.status, firstProposal.text).toBe(200)
    const firstApprover = await app.asStaff()
    const firstDecision = await firstApprover.agent.post(`/api/leave-corrections/${firstProposal.body.correction.id}/approve`)
      .send({ decision_note: 'تم التحقق من الحضور' })
    expect(firstDecision.status, firstDecision.text).toBe(200)
    const firstReplacementId = String(firstDecision.body.correction.replacement_request_ids[0])
    expect(firstReplacementId).toBeTruthy()

    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [11],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1],
    })
    expect(firstAttendance.person.id).toBe(month.person.id)
    const secondProposer = await app.asStaff()
    const secondProposal = await secondProposer.agent.post(`/api/leave-requests/${firstReplacementId}/corrections`)
      .send(correctionBody(await reasonCode()))
    expect(secondProposal.status, secondProposal.text).toBe(200)
    const secondApprover = await app.asStaff()
    const secondDecision = await secondApprover.agent.post(`/api/leave-corrections/${secondProposal.body.correction.id}/approve`)
      .send({ decision_note: 'تم التحقق من الحضور' })
    expect(secondDecision.status, secondDecision.text).toBe(200)
    const states = await ownerPool().query<{ status: string }>(
      'SELECT status FROM leave_request WHERE id = $1', [firstReplacementId],
    )
    expect(states.rows).toEqual([{ status: 'superseded' }])
  })

  it('refuses a direct-grant correction when the original grant movement is unlinked', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.BEREAVEMENT!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    await ownerPool().query(
      `UPDATE leave_balance SET leave_request_id = NULL, leave_event_id = NULL
        WHERE leave_request_id = $1 AND source = 'adjustment' AND adjusted > 0`, [request.id],
    )
    const proposer = await app.asStaff()
    const response = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`)
      .send(correctionBody(await reasonCode()))
    expect(response.status, response.text).toBe(409)
    expect(response.body.message_ar).toContain('منحة')
    const rows = await ownerPool().query('SELECT id FROM leave_correction WHERE original_leave_request_id = $1', [request.id])
    expect(rows.rows).toEqual([])
  })

  it('rechecks direct-grant linkage at approval before reversing the request debit', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.BEREAVEMENT!,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      contractId: month.contract.id, personId: month.person.id, org: month.org,
    })
    const proposer = await app.asStaff()
    const created = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`)
      .send(correctionBody(await reasonCode()))
    expect(created.status, created.text).toBe(200)
    const correctionId = String(created.body.correction.id)
    await ownerPool().query(
      `UPDATE leave_balance SET leave_request_id = NULL, leave_event_id = NULL
        WHERE leave_request_id = $1 AND source = 'adjustment' AND adjusted > 0`, [request.id],
    )
    const approver = await app.asStaff()
    const refused = await approver.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: null })
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.message_ar).toContain('منحة')
    const ledger = await ownerPool().query<{ status: string; correction_movements: number }>(
      `SELECT lr.status, count(lb.id)::int AS correction_movements
         FROM leave_request lr LEFT JOIN leave_balance lb ON lb.leave_correction_id = $2
        WHERE lr.id = $1 GROUP BY lr.status`, [request.id, correctionId],
    )
    expect(ledger.rows).toEqual([{ status: 'approved', correction_movements: 0 }])
  })

  it('includes the original leave contract even when it is no longer effective on the historical leave date', async () => {
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const request = await approvedAnnual(month, types.ANNUAL!, '2026-05-13', '2026-05-14')
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: (await ownerPool().query<{ id: string }>(
        `SELECT id FROM accounting_period WHERE department_id = $1 AND trim(year_month::text) = '2026-05'`,
        [month.department.id],
      )).rows[0]!.id,
      versionKind: 'payment', status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: run.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    const attendanceContract = await seedContractFixture({
      n: 879, personId: month.person.id, siteId: month.org.siteId, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1], effectiveFrom: '2026-05-13',
      attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000',
    })
    await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [13],
      contractId: attendanceContract.id, personId: month.person.id, org: month.org,
    })
    await ownerPool().query('UPDATE employment_contract SET effective_to = $2::date WHERE id = $1', [month.contract.id, '2026-05-13'])
    const proposer = await app.asStaff()
    const created = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`)
      .send(correctionBody(await reasonCode(), [{ from_date: '2026-05-14', to_date: '2026-05-14' }]))
    expect(created.status, created.text).toBe(200)
    const approver = await app.asStaff()
    const approved = await approver.agent.post(`/api/leave-corrections/${String(created.body.correction.id)}/approve`)
      .send({ decision_note: null })
    expect(approved.status, approved.text).toBe(200)
    const events = await ownerPool().query<{ employment_contract_id: string }>(
      `SELECT DISTINCT employment_contract_id FROM payroll_run_input_change_event
        WHERE payroll_run_id = $1 AND source_kind = 'leave_correction'`, [run.id],
    )
    expect(events.rows).toEqual([month.contract.id, attendanceContract.id].toSorted().map((employment_contract_id) => ({ employment_contract_id })))
    await drainClassificationRequests()
    const refreshes = await ownerPool().query<{ scope_ref: string }>(
      `SELECT scope_ref FROM classification_request WHERE source_ref = $1 AND scope_kind = 'contract'`,
      [created.body.correction.id],
    )
    expect(refreshes.rows).toEqual([month.contract.id, attendanceContract.id].toSorted().map((scope_ref) => ({ scope_ref })))
  })

  it('serializes concurrent proposals and approvals, returns 409 on repeated approval, and refuses all decide routes on superseded', async () => {
    const types = await seedLeaveTypesFixture()
    const leaveMonth = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [] })
    await seedLeaveBalanceFixture({ personId: leaveMonth.person.id, leaveTypeId: types.ANNUAL!, asOf: '2026-05-01', openingDays: '5.00', anchor: '2026-01-01' })
    const request = await approvedAnnual(leaveMonth, types.ANNUAL!, '2026-05-12', '2026-05-12')
    const attendance = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [12],
      personId: leaveMonth.person.id, org: leaveMonth.org, departmentId: leaveMonth.department.id,
      jobTitleId: leaveMonth.lookups.jobTitleIds[1],
    })
    const reasonCodeId = await reasonCode()
    const proposerA = await app.asStaff()
    const proposerB = await app.asStaff()
    const body = correctionBody(reasonCodeId)
    const proposals = await Promise.all([
      proposerA.agent.post(`/api/leave-requests/${request.id}/corrections`).send(body),
      proposerB.agent.post(`/api/leave-requests/${request.id}/corrections`).send(body),
    ])
    expect(proposals.map((response) => response.status).sort()).toEqual([200, 409])
    const created = proposals.find((response) => response.status === 200)!
    const correctionId = created.body.correction.id as string
    const self = await (created === proposals[0] ? proposerA.agent : proposerB.agent)
      .post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'مراجعة' })
    expect(self.status, self.text).toBe(409)
    expect(self.body.code).toBe('SameActor')

    const approverA = await app.asStaff()
    const approverB = await app.asStaff()
    const decisions = await Promise.all([
      approverA.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق' }),
      approverB.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق' }),
    ])
    expect(decisions.map((response) => response.status).sort()).toEqual([200, 409])
    const beforeRetry = await ownerPool().query<{ count: string; taken: string }>(
      `SELECT count(*)::text AS count, SUM(taken)::text AS taken FROM leave_balance
        WHERE person_id = $1 AND leave_type_id = $2`,
      [leaveMonth.person.id, types.ANNUAL],
    )
    const repeated = await (decisions[0]!.status === 200 ? approverA.agent : approverB.agent)
      .post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'إعادة المحاولة' })
    expect(repeated.status, repeated.text).toBe(409)
    const afterRetry = await ownerPool().query<{ count: string; taken: string }>(
      `SELECT count(*)::text AS count, SUM(taken)::text AS taken FROM leave_balance
        WHERE person_id = $1 AND leave_type_id = $2`,
      [leaveMonth.person.id, types.ANNUAL],
    )
    expect(afterRetry.rows).toEqual(beforeRetry.rows)

    for (const action of ['approve', 'reject', 'cancel'] as const) {
      const response = await approverA.agent.post(`/api/leave-requests/${request.id}/${action}`).send({
        note: 'محاولة قرار عادي بعد التصحيح', document_key: null, condition_kind: null,
      })
      expect(response.status, `${action}: ${response.text}`).toBe(409)
      expect(response.body.message_en).toContain('superseded')
    }
    expect(attendance.contract.id).toBeTruthy()
  })
})
