import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLeaveRequestService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedAccountingPeriodFixture,
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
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

    const retainedRequest = await approvedAnnual(leaveMonth, types.ANNUAL!, '2026-05-11', '2026-05-13')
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
    expect(response.body.message_ar).toContain('الفروقات')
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
