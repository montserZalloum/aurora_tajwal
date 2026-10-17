import { describe, expect, it } from 'vitest'
import { Dec, truncate } from '@tajwal/contracts'
import type { DecideLeaveRequestInput, LeaveBalanceRow } from '@tajwal/contracts'
import {
  createLeaveBalanceService,
  createLeavePayCalculator,
  createLeaveRequestService,
} from '../../../src/money/payroll/index.js'
import type { LeavePayPassContext } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { today } from '../../../src/platform/time.js'
import {
  HOUR,
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

const CTX: WriteContext = {
  actorId: 'p5-gate-sick-excess',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'p5-gate-sick-excess',
}

const NO_CONDITION: DecideLeaveRequestInput = {
  note: null,
  document_key: null,
  condition_kind: null,
}

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-sick-excess-reader',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.leave.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

async function balance(personId: string, sickId: string, asOf: string): Promise<LeaveBalanceRow> {
  const result = await createLeaveBalanceService().list(await readerContext(asOf), {
    person: personId,
    as_of: asOf,
    page: 1,
    limit: 50,
  })
  const row = result.rows.find((candidate) => candidate.leave_type_id === sickId)
  if (!row) throw new Error('the sick leave balance was not returned')
  return row
}

function applied(entry: unknown): Record<string, unknown> {
  if (typeof entry !== 'object' || entry === null) throw new Error('the approval omitted a day snapshot')
  return entry as Record<string, unknown>
}

function money4(value: string): string {
  return truncate(new Dec(value), 4).toString()
}

describe('gate p5 · sick excess: keep the absence, consume only the paid entitlement', () => {
  it('a sick type with no entitlement concept (accrual none, no ledger) leaves pay to the tiers — nothing is forced to 0%', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types.SICK
    if (!sick) throw new Error('seedLeaveTypesFixture returned no SICK id')
    await ownerPool().query(`UPDATE leave_type SET accrual_rule = 'none' WHERE id = $1`, [sick])
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-01',
      to: '2026-05-10',
      days: '10.00',
      status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, NO_CONDITION, CTX)
    expect(approval.request.days).toBe('10.00')
    expect((approval.request as unknown as Record<string, unknown>).unpaid_days, 'no balance to exceed').toBe('0.00')
    const entries = approval.tier_applied.map(applied)
    expect(entries.some((entry) => entry['unpaid_sick_day'] === true)).toBe(false)
    expect(entries.every((entry) => entry['pct'] === '100.00'), 'days 1–10 sit in the full-pay tier').toBe(true)
  })

  it('keeps a 20-day no-opening request, records days 15–20 at 0%, and projects the same 14-day balance', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types.SICK
    if (!sick) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const asOf = today()
    const initial = await balance(month.person.id, sick, asOf)
    expect(initial.available, 'the balance list projects the sick entitlement without an opening row').toBe('14.00')

    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-01',
      to: '2026-05-20',
      days: '20.00',
      status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, NO_CONDITION, CTX)
    expect(approval.request.days, 'the full sick absence stays approved').toBe('20.00')
    expect(approval.capped_at_balance).toBe(false)
    expect((approval.request as unknown as Record<string, unknown>).entitlement_days_taken).toBe('14.00')
    expect((approval.request as unknown as Record<string, unknown>).unpaid_days).toBe('6.00')

    const unpaidTail = approval.tier_applied.slice(14).map(applied)
    expect(unpaidTail).toHaveLength(6)
    expect(unpaidTail.every((entry) => entry['pct'] === '0.00' && entry['unpaid_sick_day'] === true)).toBe(true)
    expect(unpaidTail.every((entry) => String(entry['reason_ar']).includes('غير مدفوعة'))).toBe(true)

    const after = await balance(month.person.id, sick, asOf)
    expect(after.available, 'the unpaid tail never drives the balance below zero').toBe('0.00')
    expect(after.taken).toBe('14.00')
    expect((after as unknown as Record<string, unknown>).unpaid_days).toBe('6.00')
    const ledger = await ownerPool().query<{ taken: string; unpaid_days: string }>(
      `SELECT taken::text, unpaid_days::text FROM leave_balance
        WHERE person_id = $1 AND leave_type_id = $2 AND source = 'request'`,
      [month.person.id, sick],
    )
    expect(ledger.rows).toEqual([{ taken: '14.00', unpaid_days: '6.00' }])
  })

  it('keeps a 20-day request against an explicit 14-day opening balance', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types.SICK
    if (!sick) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: sick,
      asOf: '2026-05-01',
      openingDays: '14.00',
      anchor: '2026-05-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-01',
      to: '2026-05-20',
      days: '20.00',
      status: 'requested',
    })

    const approval = await createLeaveRequestService().decide(request.id, NO_CONDITION, CTX)
    expect(approval.request.days).toBe('20.00')
    expect(approval.capped_at_balance).toBe(false)
    expect((approval.request as unknown as Record<string, unknown>).unpaid_days).toBe('6.00')
    expect(approval.tier_applied.slice(14).map(applied).every((entry) => entry['pct'] === '0.00')).toBe(true)
    const after = await balance(month.person.id, sick, today())
    expect(after.available).toBe('0.00')
    expect(after.taken).toBe('14.00')
  })

  it('uses a partially available 10 days, then records the remaining five sick days at 0%', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types.SICK
    if (!sick) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: sick,
      asOf: '2026-05-01',
      openingDays: '10.00',
      anchor: '2026-05-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-01',
      to: '2026-05-15',
      days: '15.00',
      status: 'requested',
    })

    const approval = await createLeaveRequestService().decide(request.id, NO_CONDITION, CTX)
    expect(approval.request.days).toBe('15.00')
    expect((approval.request as unknown as Record<string, unknown>).entitlement_days_taken).toBe('10.00')
    expect((approval.request as unknown as Record<string, unknown>).unpaid_days).toBe('5.00')
    const days = approval.tier_applied.map(applied)
    expect(days.slice(0, 10).every((entry) => entry['pct'] === '100.00')).toBe(true)
    expect(days.slice(10).every((entry) => entry['pct'] === '0.00' && entry['unpaid_sick_day'] === true)).toBe(true)
    const after = await balance(month.person.id, sick, today())
    expect(after.available).toBe('0.00')
    expect(after.taken).toBe('10.00')
  })

  it('keeps a qualifying evidence-backed hospital tier paid beyond the balance', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types.SICK
    if (!sick) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: sick,
      asOf: '2026-05-01',
      openingDays: '14.00',
      anchor: '2026-05-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-01',
      to: '2026-05-20',
      days: '20.00',
      status: 'requested',
    })

    const approval = await createLeaveRequestService().decide(request.id, {
      note: null,
      document_key: 'p5-sick-excess-hospital-report',
      condition_kind: 'hospitalised',
    }, CTX)
    expect(approval.request.days).toBe('20.00')
    expect(approval.tier_applied.slice(14).map(applied).every((entry) => entry['pct'] === '100.00')).toBe(true)
    expect((approval.request as unknown as Record<string, unknown>).unpaid_days).toBe('0.00')
    expect((await balance(month.person.id, sick, today())).available).toBe('0.00')
  })

  it('prices only the paid sick days and includes the unpaid tail on the leave-pay line', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types.SICK
    if (!sick) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: sick,
      asOf: '2026-05-01',
      openingDays: '14.00',
      anchor: '2026-05-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-01',
      to: '2026-05-20',
      days: '20.00',
      status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, NO_CONDITION, CTX)

    const rosterSecondsByDate = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [`2026-05-${String(index + 1).padStart(2, '0')}`, 8 * HOUR]),
    )
    const pass: LeavePayPassContext = {
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      calendarDays: 31,
      payRate: '600.0000',
      payRateKind: 'monthly',
      templateCode: 'monthly',
      payModelParameters: { denominator_hours_per_day: 8 },
      requiredSeconds: 0,
      rosterSecondsByDate,
      leavePolicy: { ruleId: null, parameters: {} },
    }
    const lines = await createLeavePayCalculator().compute({
      leaveRequestId: request.id,
      employmentContractId: month.contract.id,
      pass,
    }, CTX)
    const line = lines.find((candidate) => candidate.lineType === 'leave_pay') as
      | (typeof lines)[number] & { unpaidDays?: string; descriptionAr?: string; leaveRequestId?: string }
      | undefined
    expect(line, 'the request produces a leave-pay line').toBeTruthy()
    expect(money4(line!.exactAmount), '14 of 20 roster days are priced at 100%').toBe('270.9677')
    expect(line!.quantitySeconds).toBe(14 * 8 * HOUR)
    expect(line!.unpaidDays).toBe('6.00')
    expect(line!.descriptionAr).toContain('غير مدفوع')
    expect(line!.leaveRequestId).toBe(request.id)
  })
})
