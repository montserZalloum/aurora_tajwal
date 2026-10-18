import { describe, expect, it } from 'vitest'
import type { LeaveBalanceRow, LeaveTypeRow } from '@tajwal/contracts'
import { createLeaveBalanceService, createLeaveRequestService, createLeaveTypeService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { daysText, projectedAccrualDays } from '../../../src/money/payroll/leave/leave-support.js'
import { today } from '../../../src/platform/time.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

const FIRST_YEAR_RULE = 'annual_grant_prorated_first_year' as never

const CTX: WriteContext = {
  actorId: 'p5-gate-first-year-proration',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'p5-gate-first-year-proration',
}

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-first-year-proration-reader',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.leave.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

async function annualBalance(personId: string, asOf: string): Promise<LeaveBalanceRow> {
  const response = await createLeaveBalanceService().list(await readerContext(asOf), {
    person: personId,
    as_of: asOf,
    page: 1,
    limit: 50,
  })
  const annualId = (await seedLeaveTypesFixture()).ANNUAL
  const row = response.rows.find((candidate) => candidate.leave_type_id === annualId)
  if (!row) throw new Error('the annual leave balance was not returned')
  return row
}

async function configureAnnualRule(annualId: string, accrualRule: string): Promise<LeaveTypeRow> {
  const response = await createLeaveTypeService().update(annualId, {
    name_ar: 'إجازة سنوية',
    annual_entitlement_days: '14.00',
    accrual_rule: accrualRule as never,
    carries_over: true,
    expires_with_contract_year: false,
    balance_cap_days: null,
    requires_document: false,
    direct_grant: false,
    counts_toward_rest_week: true,
    window_kind: 'per_contract_year',
    tiers: [{
      sequence: 1,
      from_day: 1,
      to_day: 365,
      pay_percentage: '100.00',
      condition_kind: 'none',
      condition_evidence_required: false,
    }],
  }, CTX)
  return response.leave_type
}

describe('gate p5 · annual grant with first leave-year proration', () => {
  it('prorates an April 1 joiner to 10.50 days for the first calendar leave year, then grants 14', () => {
    const type = {
      annual_entitlement_days: '14.00',
      accrual_rule: FIRST_YEAR_RULE,
      direct_grant: false,
    } as never
    expect(daysText(projectedAccrualDays(type, '2026-04-01', '2026-12-31')!)).toBe('10.50')
    expect(daysText(projectedAccrualDays(type, '2026-04-01', '2027-01-01')!)).toBe('14.00')
  })

  it('uses the same projected first-year number in the balance list and request approval', async () => {
    const types = await seedLeaveTypesFixture()
    const annualId = types.ANNUAL
    if (!annualId) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    const savedType = await configureAnnualRule(annualId, 'annual_grant_prorated_first_year')
    expect(savedType.accrual_rule).toBe('annual_grant_prorated_first_year')

    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      contractFrom: '2026-04-01',
      workedDays: [],
      classify: false,
    })
    const noOpenings = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2',
      [month.person.id, annualId],
    )
    expect(noOpenings.rows[0]?.count).toBe('0')

    expect((await annualBalance(month.person.id, '2026-12-31')).available).toBe('10.50')
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annualId,
      from: '2026-05-04',
      to: '2026-05-18',
      days: '15.00',
      status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null,
      document_key: null,
      condition_kind: null,
    }, CTX)
    expect(approval.capped_at_balance).toBe(true)
    expect(approval.request.days, 'approval caps at the balance-list projection').toBe('10.50')
    expect((await annualBalance(month.person.id, today())).available).toBe('0.00')

    const nextYear = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      contractFrom: '2026-04-01',
      classify: false,
    })
    expect((await annualBalance(nextYear.person.id, '2027-01-01')).available,
      'the new leave-year boundary grants the full annual amount').toBe('14.00')
  })

  it('preserves the existing annual_grant and monthly_pro_rata projections', () => {
    expect(daysText(projectedAccrualDays({
      annual_entitlement_days: '14.00',
      accrual_rule: 'annual_grant',
      direct_grant: false,
    }, '2026-04-01', '2026-12-31')!)).toBe('14.00')
    expect(daysText(projectedAccrualDays({
      annual_entitlement_days: '14.00',
      accrual_rule: 'monthly_pro_rata',
      direct_grant: false,
    }, '2026-04-01', '2026-12-31')!)).toBe('9.33')
  })
})
