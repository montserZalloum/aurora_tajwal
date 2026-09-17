import { describe, expect, it } from 'vitest'
import { HOUR, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  createPayrollEvaluator,
  type EvaluatedLine,
  type PayModelEvaluationInput,
} from '../../../src/money/payroll/index.js'

/**
 * `P5-FIX-06` (PD-407) — worked hours no rule prices as a premium are BASIC hours.
 *
 * Sources, line by line:
 *   · spec.md:798 (§6.5 05/gas) — rest/holiday rule «none»: the file counts the Eid's
 *     worked hours in the basic column (AV) and prices them at the basic rate; the
 *     harness read them as `holiday_work` with no `ph_multiplier` and the engine paid
 *     NOTHING for them (AV −70 on three rows, T27-H).
 *   · spec.md:796, :802, :805 — cementra-other, 07/cementra, tadamon: «none» as well; all
 *     hours × rate on the daily sites, all hours in the all_or_prorate count.
 *   · spec.md §2.4 — `holiday_work = holiday_hours × basic_hourly × ph_multiplier`,
 *     `rest_day_work = rest_day_hours × basic_hourly × rest_day_multiplier`: the premium
 *     LINE needs its multiplier; the HOURS were worked either way and a worked hour is
 *     never silently unpaid (INV-1 says they are in `actual`).
 *   · Phase 4's classification names the day's kind (holiday / rest) regardless of pay;
 *     the fold happens at pricing, never in `day_classification`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix the basic line carried 200 h and no
 *   holiday_work line existed: the 8 h were priced nowhere.
 * - **Reaches the writer.** The evaluator IS the writer.
 * - **Golden not from the SUT.** 208 h × 2000 ÷ 156 = 2666.6666 (shifts, spec.md:423).
 * - **Negative control is reachable.** The same input WITH a `ph_multiplier` prices a
 *   `holiday_work` line and leaves the basic at 200 h.
 * - **Pins sourced.** spec.md:796-805; §2.4.
 * - **Tenancy probe: N/A.** No route.
 */

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  return {
    employmentContractId: 'P5-UPW-CONTRACT',
    personId: 'P5-UPW-PERSON',
    periodRef: P5_PERIOD_MAY,
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'شفتات',
    payRateKind: 'monthly',
    payRate: '2000.0000',
    personalDailyRate: null,
    basicSeconds: 200 * HOUR,
    authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: 0,
    holidaySeconds: 0,
    phAllowanceSeconds: 0,
    requiredSeconds: 156 * HOUR,
    rosterSeconds: 156 * HOUR,
    restEntitlementSeconds: 0,
    holidayAllowanceSeconds: 0,
    restEntitlementRational: null,
    templateCode: 'shifts',
    parameters: { premium_denominator_source: 'basic', premium_denominator_hours: '0.0000' },
    ruleId: null,
    ruleSetId: 'P5-UPW-RULESET',
    ruleSetVersion: 1,
    otRuleParameters: null,
    restDayMultiplier: null,
    phMultiplier: null,
    authorisationGateOff: true,
    overtimeSeconds: 0,
    actualSeconds: 200 * HOUR,
    fingerprintExempt: false,
    resolutionFrom: null,
    restEntitlementDetail: null,
    ...overrides,
  }
}

const CTX = { actorId: 'p5-upw', actorRole: 'system', realm: 'staff' as const, requestId: 'p5-upw' }
const find = (lines: readonly EvaluatedLine[], lineType: string) => lines.find((l) => l.lineType === lineType)

describe('P5-FIX-06 · worked holiday/rest hours with no premium rule are priced as basic hours (PD-407)', () => {
  it('GAS shifts, 8 h worked on the Eid, no ph_multiplier: basic = 208 h × 2000/156 = 2666.6666, no holiday_work line', async () => {
    const { lines, trace } = await createPayrollEvaluator().evaluate(
      input({ holidaySeconds: 8 * HOUR, actualSeconds: 208 * HOUR }),
      CTX,
    )
    expect(find(lines, 'holiday_work'), 'no rule prices a holiday premium').toBeUndefined()
    expect(find(lines, 'basic')?.quantitySeconds, 'the worked hours are basic hours').toBe(208 * HOUR)
    expect(find(lines, 'basic')?.amount).toBe('2666.6666')
    expect(
      trace.some((step) => step.kind === 'input' && step.label === 'holiday_hours_as_basic'),
      'the trace says the fold happened and why',
    ).toBe(true)
  })

  it('rest-day work with no rest_day_multiplier folds the same way: 4 h ⇒ basic 204 h', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      input({ restDaySeconds: 4 * HOUR, actualSeconds: 204 * HOUR }),
      CTX,
    )
    expect(find(lines, 'rest_day_work')).toBeUndefined()
    expect(find(lines, 'basic')?.quantitySeconds).toBe(204 * HOUR)
  })

  it('negative control — WITH a ph_multiplier the 8 h are a holiday_work line and the basic stays 200 h', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      input({ holidaySeconds: 8 * HOUR, actualSeconds: 208 * HOUR, phMultiplier: '1.5000' }),
      CTX,
    )
    expect(find(lines, 'basic')?.quantitySeconds).toBe(200 * HOUR)
    expect(find(lines, 'holiday_work')?.quantitySeconds).toBe(8 * HOUR)
    // 8 × 2000/156 × 1.5 = 153.8461…
    expect(find(lines, 'holiday_work')?.amount).toBe('153.8461')
  })
})
