import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLeaveBalanceService, createLeaveRequestService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { today } from '../../../src/platform/time.js'
import {
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const APPROVER: WriteContext = {
  actorId: 'P5-CORRECTION-PROJECTED-BALANCE-APPROVER',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'P5-CORRECTION-PROJECTED-BALANCE-APPROVAL',
}

function monthStartOffset(asOf: string, offset: number): string {
  const date = new Date(`${asOf.slice(0, 7)}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 10)
}

function balanceReader(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>, asOf: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'P5-CORRECTION-PROJECTED-BALANCE-READER',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.leave.read'],
      legalEntityId: month.org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: month.org.legalEntityId }],
    asOf,
  }
}

async function annualBalance(
  month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>,
  annualId: string,
  asOf: string,
) {
  const result = await createLeaveBalanceService().list(balanceReader(month, asOf), {
    person: month.person.id,
    as_of: asOf,
    page: 1,
    limit: 50,
  })
  const row = result.rows.find((candidate) => candidate.leave_type_id === annualId)
  if (!row) throw new Error('the annual balance was not returned')
  return row
}

describe('P-5 · approved-leave corrections preserve projected annual accrual', () => {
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

  async function createAnnualCase(openingDays?: string) {
    const types = await seedLeaveTypesFixture()
    const annualId = types.ANNUAL
    if (!annualId) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const asOf = today()
    const period = asOf.slice(0, 7)
    const contractFrom = monthStartOffset(asOf, -10)
    const fromDate = `${period}-01`
    const toDate = `${period}-05`
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      contractFrom,
      workedDays: [],
      restWeekdays: [],
      ssEnrolled: false,
      classify: false,
    })

    if (openingDays !== undefined) {
      await seedLeaveBalanceFixture({
        personId: month.person.id,
        leaveTypeId: annualId,
        asOf: contractFrom,
        openingDays,
        anchor: contractFrom,
      })
    }

    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annualId,
      from: fromDate,
      to: toDate,
      days: '5.00',
      status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null,
      document_key: null,
      condition_kind: null,
    }, { ...APPROVER, legalEntityId: month.org.legalEntityId })

    // Ten complete months at 14 annual days project 14 × 10 ÷ 12 = 11.66 days
    // after the list's two-place truncation. The opening-row variant deliberately
    // uses a fixed 8-day opening balance instead of a projection.
    const expectedAccrued = openingDays === undefined ? '11.66' : '0.00'
    const expectedAvailable = openingDays === undefined ? '6.66' : '3.00'
    const afterApproval = await annualBalance(month, annualId, asOf)
    expect(afterApproval.accrued).toBe(expectedAccrued)
    expect(afterApproval.taken).toBe('5.00')
    expect(afterApproval.available).toBe(expectedAvailable)
    expect(afterApproval.contract_year_anchor).toBe(contractFrom)

    return { asOf, annualId, contractFrom, fromDate, month, requestId: request.id }
  }

  async function proposeAndApprove(
    caseData: Awaited<ReturnType<typeof createAnnualCase>>,
    workedDays: number[],
    ranges: Array<{ from_date: string; to_date: string }>,
    kind: 'replace' | 'cancel',
  ) {
    const { month, fromDate } = caseData
    await seedPayrollMonthFixture({
      period: caseData.asOf.slice(0, 7),
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      workedDays,
      restWeekdays: [],
      contractId: month.contract.id,
      personId: month.person.id,
      org: month.org,
      departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1],
      ssEnrolled: false,
      classify: false,
    })

    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const proposer = await app.asStaff()
    const approver = await app.asStaff()
    const proposal = await proposer.agent.post(`/api/leave-requests/${caseData.requestId}/corrections`).send({
      kind,
      ranges,
      reason_code_id: reasonCodeId,
      note: 'عمل الموظف خلال الإجازة المعتمدة',
    })
    expect(proposal.status, proposal.text).toBe(200)
    const correctionId = String(proposal.body.correction.id)
    const approval = await approver.agent.post(`/api/leave-corrections/${correctionId}/approve`)
      .send({ decision_note: 'تم التحقق من الحضور' })
    expect(approval.status, approval.text).toBe(200)
    expect(fromDate).toBe(`${caseData.asOf.slice(0, 7)}-01`)
  }

  it('subtracts only the three retained days from the projected accrual after canceling two worked days', async () => {
    const testCase = await createAnnualCase()
    const { fromDate, month, annualId, asOf, contractFrom } = testCase
    await proposeAndApprove(testCase, [1, 2], [
      { from_date: `${asOf.slice(0, 7)}-03`, to_date: `${asOf.slice(0, 7)}-05` },
    ], 'replace')

    const after = await annualBalance(month, annualId, asOf)
    // Independent oracle: projected accrual 11.66 − retained leave 3.00 = 8.66.
    expect(after.accrued).toBe('11.66')
    expect(after.taken).toBe('3.00')
    expect(after.available).toBe('8.66')
    expect(after.contract_year_anchor).toBe(contractFrom)
    expect(fromDate).toBe(`${asOf.slice(0, 7)}-01`)
  })

  it('keeps the projected accrual after a full cancellation with no replacement request', async () => {
    const testCase = await createAnnualCase()
    const { month, annualId, asOf, contractFrom } = testCase
    await proposeAndApprove(testCase, [1, 2, 3, 4, 5], [], 'cancel')

    const after = await annualBalance(month, annualId, asOf)
    // Independent oracle: the full reversal restores all five days; 11.66 stays projected.
    expect(after.accrued).toBe('11.66')
    expect(after.taken).toBe('0.00')
    expect(after.available).toBe('11.66')
    expect(after.contract_year_anchor).toBe(contractFrom)
  })

  it('keeps the opening movement anchor unchanged after a correction', async () => {
    const testCase = await createAnnualCase('8.00')
    const { month, annualId, asOf, contractFrom } = testCase
    await proposeAndApprove(testCase, [1, 2], [
      { from_date: `${asOf.slice(0, 7)}-03`, to_date: `${asOf.slice(0, 7)}-05` },
    ], 'replace')

    const after = await annualBalance(month, annualId, asOf)
    // The opening movement owns the anchor: 8.00 opening − 3.00 retained leave = 5.00.
    expect(after.opening_days).toBe('8.00')
    expect(after.accrued).toBe('0.00')
    expect(after.taken).toBe('3.00')
    expect(after.available).toBe('5.00')
    expect(after.contract_year_anchor).toBe(contractFrom)
  })
})
