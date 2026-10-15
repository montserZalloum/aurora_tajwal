import { Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { HOUR, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  createPayModelPricer,
  createPayrollEvaluator,
  type EvaluatedLine,
  type PayModelEvaluationInput,
  type PayslipLine,
} from '../../../src/money/payroll/index.js'

/**
 * `P5-FIX-05` (a, b) — the corpus harness's two engine findings on rates (T27-H §5.1, §5.2).
 *
 * Sources, line by line:
 *   · PD-355 — `payslip_line.unit_rate` is `NUMERIC(40,20)` BECAUSE `600 ÷ 248` does not
 *     terminate: the stored rate is the PER-HOUR rate the trace and P-4 show beside the
 *     hours («السعر»), never a per-second figure. The basic pricers had stored
 *     `salary ÷ denominator_seconds`; the premium lines stored `salary ÷ denominator_hours`
 *     — two units under one column, and the override re-pricer (FIX-05 c) could not tell
 *     them apart.
 *   · spec.md:423 / requirements.md:216 — Golden: «OT on a hardcoded 290 base»;
 *     `ot_rule.base_override` (ot_rule.ts:15-17, :42).
 *   · 05/golden's AW column — the file prices EVERY cohort's overtime as
 *     `hours × 290 ÷ 248 × 1.25`: the 290 is a SALARY-shaped base and 248 is the statutory
 *     8-hour day over May's 31 calendar days (PRD §5.5.4's `salary/248`). The daily-wage
 *     branch had used 290 as an hourly rate (`14318.75` for 39.5 h).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix `unit_rate` on a monthly basic line was
 *   `0.00067204…` (per second) and Golden's 39.5 h was 14318.7500; both assertions fail on
 *   the value, not on a missing symbol.
 * - **Reaches the writer.** The pricers and the evaluator ARE the writers; no fixture.
 * - **Golden not from the SUT.** Every figure is hand-computed from the cited formula.
 * - **Negative control is reachable.** The monthly override case below keeps the 600
 *   salary and only sets `base_override`; a pricer that ignored the override answers
 *   30.2419 (the pay-model-witnesses figure), not 14.6169.
 * - **Pins sourced.** PD-355; spec.md:423; ot_rule.ts:42; 05/golden AW.
 * - **Tenancy probe: N/A.** No route.
 */

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  return {
    employmentContractId: 'P5-URH-CONTRACT',
    personId: 'P5-URH-PERSON',
    periodRef: P5_PERIOD_MAY,
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '0.0000',
    personalDailyRate: null,
    basicSeconds: 0,
    authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: 0,
    holidaySeconds: 0,
    phAllowanceSeconds: 0,
    requiredSeconds: 0,
    rosterSeconds: 0,
    restEntitlementSeconds: 0,
    holidayAllowanceSeconds: 0,
    restEntitlementRational: null,
    templateCode: 'daily_wage',
    parameters: {},
    ruleId: null,
    ruleSetId: 'P5-URH-RULESET',
    ruleSetVersion: 1,
    otRuleParameters: null,
    restDayMultiplier: null,
    phMultiplier: null,
    authorisationGateOff: true,
    overtimeSeconds: 0,
    actualSeconds: 0,
    fingerprintExempt: false,
    resolutionFrom: null,
    restEntitlementDetail: null,
    ...overrides,
  }
}

const hours = (h: number): number => h * HOUR
const CTX = { actorId: 'p5-urh', actorRole: 'system', realm: 'staff' as const, requestId: 'p5-urh' }

const OT_290 = {
  enabled: true,
  basic_denominator: '1.0000',
  premium_denominator: '1.0000',
  basic_hourly: '1.0000',
  premium_flat_hourly: '1.7500',
  ot_base_includes_allowances: false,
  variant: 'multiplier',
  multiplier: '1.2500',
  base_override: '290.0000',
}

function basicLine(lines: EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((entry) => entry.lineType === 'basic')
  if (!line) throw new Error('unit-rate witness: the pricer returned no basic line')
  return line
}

/** The 20-dp stored rate brought to 6 dp for a readable pin (truncated, INV-6's direction). */
const rate6 = (line: EvaluatedLine): string =>
  new Dec(line.unitRate ?? '0').toDecimalPlaces(6, Dec.ROUND_DOWN).toString()

describe('P5-FIX-05 (a) · unit_rate is the PER-HOUR rate on every hour-class line (PD-355)', () => {
  it('monthly 600 on 8 h × 31 d: 600 ÷ 248 = 2.419354…', () => {
    const lines = createPayModelPricer('monthly').price(
      input({
        templateCode: 'monthly', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
        parameters: { salary: '600.0000', denominator_hours_per_day: 8 },
        basicSeconds: hours(208), actualSeconds: hours(208),
      }),
    )
    expect(rate6(basicLine(lines)), '600 ÷ 248, not 600 ÷ 892800').toBe('2.419354')
    // The identity the rate must satisfy: hours × rate ≈ the line (within the 20-dp cut).
    expect(new Dec(basicLine(lines).unitRate ?? '0').mul(208).toDecimalPlaces(3, Dec.ROUND_DOWN).toString()).toBe('503.225')
  })

  it('shifts 2000 at المطلوب 156 h: 2000 ÷ 156 = 12.820512…', () => {
    const lines = createPayModelPricer('shifts').price(
      input({
        templateCode: 'shifts', attendanceType: 'شفتات', payRateKind: 'monthly', payRate: '2000.0000',
        requiredSeconds: hours(156), basicSeconds: hours(150), actualSeconds: hours(150),
      }),
    )
    expect(rate6(basicLine(lines))).toBe('12.820512')
  })

  it('daily_wage salary_div_days (Golden 27 / 12): 500 ÷ 27 ÷ 12 = 1.543209… per hour, and the line is hours × that', () => {
    const lines = createPayModelPricer('daily_wage').price(
      input({
        parameters: { day_divisor: 12, rate_source: 'salary_div_days', days_param: 27 },
        payRate: '500.0000', basicSeconds: hours(240), actualSeconds: hours(240),
      }),
    )
    expect(rate6(basicLine(lines))).toBe('1.543209')
    expect(truncate(new Dec(basicLine(lines).exactAmount), 4).toString(), '240 h × 500/324').toBe('370.3703')
  })

  it('prices daily-wage rest work at an exact flat 1.0000 JOD/h when that mode is selected', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      input({
        parameters: { rate_source: 'personal_flat_day', day_divisor: 8 },
        payRate: '14.0000',
        restDaySeconds: hours(3),
        actualSeconds: hours(3),
        restDayMultiplier: null,
        restDayFlatHourly: '1.0000',
      }),
      CTX,
    )
    const rest = lines.find((line) => line.lineType === 'rest_day_work')
    expect(rest?.unitRate).toBe('1.00000000000000000000')
    expect(rest?.amount, '3 hours × exactly 1 JOD/hour').toBe('3.0000')
  })

  it('flat_cycle 40 ÷ 12: 3.333333… per hour', () => {
    const lines = createPayModelPricer('flat_cycle').price(
      input({
        templateCode: 'flat_cycle', attendanceType: 'مقطوع', personalDailyRate: '40.0000',
        parameters: { standard_day_hours: 12 }, basicSeconds: hours(120), actualSeconds: hours(120),
      }),
    )
    expect(rate6(basicLine(lines))).toBe('3.333333')
  })

  it('all_or_prorate 900 at threshold 260 h, full attendance: 900 ÷ 260 = 3.461538… per hour', () => {
    const lines = createPayModelPricer('all_or_prorate').price(
      input({
        templateCode: 'all_or_prorate', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '900.0000',
        requiredSeconds: hours(260), parameters: { threshold_hours: '260.0000' },
        basicSeconds: hours(260), actualSeconds: hours(260),
      }),
    )
    expect(rate6(basicLine(lines))).toBe('3.461538')
  })
})

describe('P5-FIX-05 (b) · ot_rule.base_override is a salary-shaped base priced on the statutory 8 h day (Golden 290 ÷ 248)', () => {
  const amountOf = (lines: readonly PayslipLine[], lineType: string, hourClass: string) =>
    lines.find((l) => l.lineType === lineType && l.hourClass === hourClass)?.amount

  it('Golden daily-wage (salary_div_days 27 / 12), 39.5 h OT at ×1.25 = 39.5 × 290/248 × 1.25 = 57.7368 (file AW 57.73689516…)', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      input({
        parameters: { day_divisor: 12, rate_source: 'salary_div_days', days_param: 27 },
        payRate: '500.0000',
        basicSeconds: hours(200), overtimeSeconds: hours(39.5), authorisedOvertimeSeconds: hours(39.5),
        actualSeconds: hours(239.5), otRuleParameters: OT_290,
      }),
      CTX,
    )
    expect(amountOf(lines, 'overtime', 'overtime'), 'the 290 is a monthly base over 8 × 31 h, never an hourly rate').toBe('57.7368')
    const ot = lines.find((l) => l.lineType === 'overtime' && l.hourClass === 'overtime')
    expect(rate6(ot!), 'unit_rate is the per-hour base the multiplier rides: 290 ÷ 248').toBe('1.169354')
  })

  it('the same override on a monthly 600 contract: 10 h × 290/248 × 1.25 = 14.6169 (negative control: 30.2419 without it)', async () => {
    const monthly = (otRuleParameters: Record<string, unknown>) =>
      input({
        templateCode: 'monthly', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
        parameters: { salary: '600.0000', denominator_hours_per_day: 8 },
        basicSeconds: hours(208), overtimeSeconds: hours(10), authorisedOvertimeSeconds: hours(10),
        actualSeconds: hours(218), otRuleParameters,
      })
    const withOverride = await createPayrollEvaluator().evaluate(monthly(OT_290), CTX)
    expect(amountOf(withOverride.lines, 'overtime', 'overtime')).toBe('14.6169')
    const without = await createPayrollEvaluator().evaluate(monthly({ ...OT_290, base_override: null }), CTX)
    expect(amountOf(without.lines, 'overtime', 'overtime')).toBe('30.2419')
  })
})
