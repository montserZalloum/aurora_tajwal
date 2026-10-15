import { describe, expect, it } from 'vitest'
import type { DecideLeaveRequestInput, LeaveBalancesQuery } from '@tajwal/contracts'
import { createLeaveBalanceService, createLeaveRequestService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { today } from '../../../src/platform/time.js'
import { seedLeaveRequestFixture, seedLeaveTypesFixture, seedPayrollMonthFixture } from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

const CTX: WriteContext = {
  actorId: 'p5-gate-leave-entitlement',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'p5-gate-leave-entitlement',
}

const DECIDE: DecideLeaveRequestInput = { note: null, document_key: null, condition_kind: null }

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-leave-entitlement-reader',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.leave.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p5 · leave-entitlement-availability: request caps match projected balances', () => {
  it('uses annual and sick grants without opening rows, then subtracts use before exhaustion', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    const sick = leaveTypes.SICK
    if (annual === undefined || sick === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL/SICK id')

    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      contractFrom: '2026-01-01',
      classify: false,
    })
    const { rows: priorRows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE person_id = $1 AND leave_type_id = ANY($2::text[])',
      [month.person.id, [annual, sick]],
    )
    expect(priorRows[0]?.count, 'the fixture has no opening or accrual rows').toBe('0')

    const balances = createLeaveBalanceService()
    const requests = createLeaveRequestService()
    const asOf = today()
    const query: LeaveBalancesQuery = { person: month.person.id, as_of: asOf, page: 1, limit: 50 }
    const initial = await balances.list(await readerContext(asOf), query)
    const initialByType = new Map(initial.rows.map((row) => [row.leave_type_id, row]))
    expect(initialByType.get(annual)?.available, 'annual monthly-pro-rata entitlement is visible without an opening row').toBe('10.50')
    expect(initialByType.get(sick)?.available, 'sick grant is visible without an opening row').toBe('14.00')

    const annualRequest = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-18',
      days: '15.00',
      status: 'requested',
    })
    const annualApproval = await requests.decide(annualRequest.id, DECIDE, CTX)
    expect(annualApproval.capped_at_balance, 'an oversized first annual request is capped to the visible grant').toBe(true)
    expect(annualApproval.request.days).toBe('10.50')

    const annualAfterUse = await balances.list(await readerContext(asOf), query)
    expect(new Map(annualAfterUse.rows.map((row) => [row.leave_type_id, row])).get(annual)?.available).toBe('0.00')

    const exhaustedAnnual = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-19',
      to: '2026-05-19',
      days: '1.00',
      status: 'requested',
    })
    await expect(requests.decide(exhaustedAnnual.id, DECIDE, CTX)).rejects.toMatchObject({
      status: 409,
      code: 'LeaveBalanceExhausted',
    })

    const partialSick = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-20',
      to: '2026-05-21',
      days: '2.00',
      status: 'requested',
    })
    await requests.decide(partialSick.id, DECIDE, CTX)
    const afterPartialSick = await balances.list(await readerContext(asOf), query)
    expect(new Map(afterPartialSick.rows.map((row) => [row.leave_type_id, row])).get(sick)?.available,
      'the request movement is subtracted from the same projected grant').toBe('12.00')

    const useRemainder = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-22',
      to: '2026-06-05',
      days: '15.00',
      status: 'requested',
    })
    const remainderApproval = await requests.decide(useRemainder.id, DECIDE, CTX)
    expect(remainderApproval.capped_at_balance, 'the remaining request is capped to the list value').toBe(true)
    expect(remainderApproval.request.days).toBe('12.00')

    const afterSickExhaustion = await balances.list(await readerContext(asOf), query)
    expect(new Map(afterSickExhaustion.rows.map((row) => [row.leave_type_id, row])).get(sick)?.available).toBe('0.00')

    const exhaustedSick = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-06-06',
      to: '2026-06-06',
      days: '1.00',
      status: 'requested',
    })
    await expect(requests.decide(exhaustedSick.id, DECIDE, CTX)).rejects.toMatchObject({
      status: 409,
      code: 'LeaveBalanceExhausted',
    })
  })

  it('subtracts partial annual use from the no-opening projection and exhausts its remainder', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const month = await seedPayrollMonthFixture({
      period: '2026-06',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      contractFrom: '2026-01-01',
      classify: false,
    })
    const { rows: priorRows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2',
      [month.person.id, annual],
    )
    expect(priorRows[0]?.count, 'the fixture has no opening or accrual rows').toBe('0')

    const balances = createLeaveBalanceService()
    const requests = createLeaveRequestService()
    const asOf = today()
    const query: LeaveBalancesQuery = { person: month.person.id, as_of: asOf, page: 1, limit: 50 }
    const initial = await balances.list(await readerContext(asOf), query)
    expect(initial.rows.find((row) => row.leave_type_id === annual)?.available).toBe('10.50')

    const partial = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-06-01',
      to: '2026-06-03',
      days: '3.00',
      status: 'requested',
    })
    await requests.decide(partial.id, DECIDE, CTX)
    const afterPartial = await balances.list(await readerContext(asOf), query)
    expect(afterPartial.rows.find((row) => row.leave_type_id === annual)?.available,
      'the list retains the unspent statutory projection').toBe('7.50')

    const consumeRemainder = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-06-04',
      to: '2026-06-13',
      days: '10.00',
      status: 'requested',
    })
    const remainder = await requests.decide(consumeRemainder.id, DECIDE, CTX)
    expect(remainder.capped_at_balance).toBe(true)
    expect(remainder.request.days).toBe('7.50')

    const exhausted = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-06-14',
      to: '2026-06-14',
      days: '1.00',
      status: 'requested',
    })
    await expect(requests.decide(exhausted.id, DECIDE, CTX)).rejects.toMatchObject({
      status: 409,
      code: 'LeaveBalanceExhausted',
    })
  })
})
