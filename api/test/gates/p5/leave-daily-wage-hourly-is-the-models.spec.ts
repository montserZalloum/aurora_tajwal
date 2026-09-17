import { SCOPE_LEVELS, Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import { createLeavePayCalculator, type EvaluatedLine } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'

/**
 * `P5-FIX-07` (b) — a daily-wage contract's leave day is priced on the PAY MODEL's own
 * hourly, whichever `rate_source` it names (T27-B1 §5.3).
 *
 * Sources, line by line:
 *   · PD-393 / spec.md:494 — `leave_pay = roster_hours_of_that_day × basic_hourly_rate ×
 *     tier_percentage`, «daily-wage ⇒ hours × rate»: the rate is the model's hour
 *     (`dailyWageBasicHourly`: fixed_site_rate ÷ divisor, ratio, salary ÷ days ÷ divisor, …).
 *   · spec.md:423 — GAS/JPMC/Shidiya يوميات `(basic ÷ 8) × 14`: the site rate is 14 JOD per
 *     8-hour day, so an hour is 1.75 and an 8 h leave day at 100 % is 14.0000.
 *   · `leave/pay.calculator.ts` priced every daily-wage day as `pay_rate ÷ day_divisor`,
 *     right only for `personal_flat_day` (the template default — which is why no spec
 *     caught it): a fixed-site-rate contract whose pay_rate column holds 290 priced a
 *     leave hour at 36.25.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix the line is 8 × 290 ÷ 8 = 290.0000.
 * - **Reaches the writer.** The calculator IS the writer; the fixture seeds the contract,
 *   the cohort rule and the request only.
 * - **Golden not from the SUT.** 8 h × 14 ÷ 8 × 100 % = 14.0000 (spec.md:423).
 * - **Negative control is reachable.** The same contract under the template's default
 *   `personal_flat_day` prices 8 × 290 ÷ 8 = 290.0000 — the old figure is still reachable
 *   where it is right.
 * - **Pins sourced.** PD-393; spec.md:423, :494.
 * - **Tenancy probe: N/A.** No route.
 */

const CTX: WriteContext = {
  actorId: 'p5-leave-daily',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-leave-daily',
}

function cohort(parameters: Record<string, unknown>): RuleSpec {
  return {
    kind: 'pay_model',
    targeting: {
      all: [
        { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
        { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
      ],
    },
    priority: 2,
    scopeLevel: SCOPE_LEVELS.system,
    templateId: payModelTemplateId('daily_wage'),
    parameters,
  }
}

function leaveLine(lines: readonly EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === 'leave_pay')
  if (!line) throw new Error(`no leave_pay line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

async function priceOneSickDay(parameters: Record<string, unknown>): Promise<string> {
  await seedPayrollRuleLayer({ extraRules: [cohort(parameters)] })
  const sick = (await seedLeaveTypesFixture()).SICK
  if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
  const month = await seedPayrollMonthFixture({
    period: '2026-05',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '290.0000',
    hoursPerDay: 8,
    classify: false,
  })
  const request = await seedLeaveRequestFixture({
    personId: month.person.id,
    contractId: month.contract.id,
    leaveTypeId: sick,
    from: '2026-05-04',
    to: '2026-05-04',
    days: '1.00',
    status: 'approved',
  })
  const lines = await createLeavePayCalculator().compute(
    { leaveRequestId: request.id, employmentContractId: month.contract.id },
    CTX,
  )
  return truncate(new Dec(leaveLine(lines).exactAmount), 4).toString()
}

describe('P5-FIX-07 (b) · a daily-wage leave day is priced on the pay model’s own hourly (PD-393)', () => {
  it('fixed_site_rate 14 / 8: one 8 h sick day at 100 % = 8 × 14 ÷ 8 = 14.0000', async () => {
    expect(
      await priceOneSickDay({ day_divisor: 8, rate_source: 'fixed_site_rate', fixed_site_rate: '14.0000' }),
      'the site rate, never the contract’s pay_rate column ÷ divisor',
    ).toBe('14.0000')
  })

  it('negative control — personal_flat_day 290 / 8: the same day is 8 × 290 ÷ 8 = 290.0000', async () => {
    expect(await priceOneSickDay({ day_divisor: 8, rate_source: 'personal_flat_day' })).toBe('290.0000')
  })
})
