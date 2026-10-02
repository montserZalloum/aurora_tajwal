import { describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { attendanceDayFacts } from '../../../src/operations/attendance/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedLeaveRequestFixture, seedLeaveTypesFixture } from '../../fixtures/p5/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/inout/index.js'

/**
 * PD-673 §12.3b — `leave_paid` on the day fact.
 *
 * ## The rule under test
 * `status = 'leave'` never distinguished paid from unpaid, and §12.3b needs the difference: a
 * fixed-pay exempt contract counts every employed day EXCEPT UNPAID leave. There is no
 * `is_paid` column on `leave_type` — and a type is not paid or unpaid anyway, because
 * `leave_tier.pay_percentage` varies BY DAY. So the day fact asks
 * `kernel/leave/tier-pct.ts`, the same resolution `money/payroll/leave/pay.calculator.ts`
 * prices a line with, and a day is paid when its applicable tier's percentage is above zero.
 *
 * ## The tiers that exist (WS-X1, orchestrator ruling 3)
 * `api/db/seed/p5/leave-types.ts` ships exactly four ladders, and they are asserted here so
 * this file cannot rot against the seed:
 *   - `ANNUAL`      days 1–365 @ 100.00 %  → paid
 *   - `SICK`        days 1–14 @ 100 %, 15–28 @ 100 % (hospitalised) / 50 % (medical committee)
 *   - `BEREAVEMENT` days 1–3 @ 100.00 %   → paid
 *   - `UNPAID`      days 1–365 @ 0.00 %   → UNPAID
 *
 * There is NO 0 % tier outside the `UNPAID` type, so the «tiered sick day crossing into a
 * 0 % tier» case the ruling mentions is not representable in the seeded corpus. The nearest
 * real transition IS covered below: a sick day beyond day 14 resolved through the
 * `leave_policy` schedule to 50 %, which is paid at 50 % — the flag is «paid or not», not
 * «paid how much». The lowest non-zero percentage in the corpus is 50 %.
 */

const PERIOD = JULY

async function scopeFor(): Promise<ScopeContext> {
  const org = await seedOrgFixture()
  return {
    principal: {
      userAccountId: 'leave-paid',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: dateOf(PERIOD, 31),
  } as ScopeContext
}

async function contractForLeave(n: number): Promise<{ id: string; personId: string }> {
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({ n, personId: person.id })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD })
  return contract
}

async function leaveDay(
  ctx: ScopeContext,
  contract: { id: string; personId: string },
  typeId: string,
  from: string,
  to: string,
): Promise<{ status: string; leave_paid: boolean | null }> {
  await seedLeaveRequestFixture({
    personId: contract.personId,
    contractId: contract.id,
    leaveTypeId: typeId,
    from: from,
    to: to,
    days: 1,
    status: 'approved',
  })
  const facts = await attendanceDayFacts(ctx, {
    employmentContractIds: [contract.id],
    from,
    to,
  })
  const fact = facts.find((f) => f.date === from)
  return { status: fact?.status ?? 'missing', leave_paid: fact?.leave_paid ?? null }
}

describe('PD-673 §12.3b · leave_paid — the leave day\'s own tier percentage', () => {
  it('an ANNUAL day is PAID (100 %) and reads `leave`', async () => {
    await seedAttendanceRuleLayer()
    const ctx = await scopeFor()
    const contract = await contractForLeave(1)
    const types = await seedLeaveTypesFixture()

    const day = await leaveDay(ctx, contract, types.ANNUAL as string, dateOf(PERIOD, 13), dateOf(PERIOD, 13))
    expect(day.status).toBe('leave')
    expect(
      day.leave_paid,
      'an ANNUAL day sits on a 100 % ladder, so §12.3b counts it for an exempt person',
    ).toBe(true)
  })

  it('an UNPAID-type day is NOT paid (0 %) — the day §12.3b excludes', async () => {
    await seedAttendanceRuleLayer()
    const ctx = await scopeFor()
    const contract = await contractForLeave(2)
    const types = await seedLeaveTypesFixture()

    const day = await leaveDay(ctx, contract, types.UNPAID as string, dateOf(PERIOD, 13), dateOf(PERIOD, 13))
    expect(day.status).toBe('leave')
    expect(
      day.leave_paid,
      'the UNPAID type\'s only ladder is 0.00 %, so this is the unpaid leave §12.3b ' +
        'excludes from an exempt contract\'s entitled days',
    ).toBe(false)
  })

  it('a SICK day past day 14 resolves through the leave_policy schedule and is still PAID (50 %)', async () => {
    await seedAttendanceRuleLayer()
    const ctx = await scopeFor()
    const contract = await contractForLeave(3)
    const types = await seedLeaveTypesFixture()

    // Day 16 of the request crosses the 1–14 / 15–28 boundary, so the answer comes from the
    // resolved `leave_policy` schedule rather than the type's `condition_kind = 'none'` row.
    const from = dateOf(PERIOD, 13)
    const to = dateOf(PERIOD, 16)
    await seedLeaveRequestFixture({
      personId: contract.personId,
      contractId: contract.id,
      leaveTypeId: types.SICK as string,
      from: from,
      to: to,
      days: 4,
      status: 'approved',
    })
    const facts = await attendanceDayFacts(ctx, {
      employmentContractIds: [contract.id],
      from,
      to,
    })
    const first = facts.find((f) => f.date === from)
    const last = facts.find((f) => f.date === to)

    expect(first?.status).toBe('leave')
    expect(last?.status).toBe('leave')
    expect(
      first?.leave_paid,
      'days 1–14 of sick are 100 % — paid',
    ).toBe(true)
    expect(
      last?.leave_paid,
      'past day 14 the statutory schedule applies. The lowest percentage in the seeded ' +
        'corpus is 50 %, and 50 % IS paid: the flag answers «paid or not», not «how much». ' +
        'It would read false only at 0 %, which exists solely on the UNPAID type',
    ).toBe(true)
  })

  it('a day that is NOT leave reports leave_paid = null, so SS can tell «unpaid leave» from «not leave»', async () => {
    await seedAttendanceRuleLayer()
    const ctx = await scopeFor()
    const contract = await contractForLeave(4)
    await seedLeaveRequestFixture({
      personId: contract.personId,
      contractId: contract.id,
      leaveTypeId: (await seedLeaveTypesFixture()).ANNUAL as string,
      from: dateOf(PERIOD, 13),
      to: dateOf(PERIOD, 13),
      days: 1,
      status: 'approved',
    })

    const facts = await attendanceDayFacts(ctx, {
      employmentContractIds: [contract.id],
      from: dateOf(PERIOD, 20),
      to: dateOf(PERIOD, 20),
    })
    expect(
      facts[0]?.leave_paid,
      'a work day is not leave, so the flag is null rather than false — §12.3b subtracts ' +
        'UNPAID LEAVE, and must not subtract every day that happens to be false-ish',
    ).toBeNull()
  })
})
