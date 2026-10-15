import { Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { HOUR, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  createPayModelPricer,
  createPayrollEvaluator,
  type EvaluatedLine,
  type PayModelEvaluationInput,
} from '../../../src/money/payroll/index.js'

/**
 * `gate.md` §2.3 row `pay-model-witnesses.spec.ts` (gate.md:97):
 *
 *   > every corpus witness of `spec.md` §2.3 (six daily-wage variants, shifts 156/144/168–204,
 *   > all_or_prorate 260/310, flat_cycle ÷12, lump_sum)
 *
 * Sources, line by line:
 *   · spec.md:419-428 (§2.3) — the template table: `monthly`, `shifts` (`basic × salary ÷
 *     المطلوب`), `daily_wage` with `rate_source ∈ {fixed_site_rate, ratio, personal_hourly,
 *     salary_div_days, rate_div_12, personal_flat_day}`, `all_or_prorate` (`threshold_hours`,
 *     T 260 / TT 310), `flat_cycle` (`hours × rate ÷ standard_day`), `lump_sum`.
 *   · requirements.md:216 (§4.6) — the four base formulas, with the six daily-wage sites.
 *   · `pay_model.ts` — the parameter schemas (PAY_MODEL_CODES:25-33; daily_wage:75-99;
 *     all_or_prorate:119-123; flat_cycle:132-137; lump_sum:106-111).
 *   · The working example in the brief: 2,000 salary, 156 h المطلوب, 150 h basic ⇒ 1923.0769.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayModelPricer(code)` throws
 *   `owedBy('PayModelPricer(<code>)', 'P5-T06')` — the evaluator is T06's, and the seed
 *   still registers these codes with `implementation_key = NotImplementedTemplate`
 *   (`rule_template`, pay_model.ts:21, §3).
 * - **Reaches the writer.** The pricer IS the writer; no fixture is involved.
 * - **Golden not from the SUT.** Every expected string below is hand-computed from stated
 *   inputs and the cited formula, at 4 dp (truncated, never rounded — INV-6).
 * - **Negative control is reachable.** The all_or_prorate pair is full-at-threshold and
 *   prorated-below it, so a pricer that always pays full fails the second.
 * - **Pins sourced.** Each formula cites its spec.md line in the case comment.
 * - **Tenancy probe: N/A.** No route, no entity-scoped read.
 *
 * MONEY IS NOT COMPUTED IN JS — the expected strings are literals; the result is brought to
 * 4 dp with `truncate(new Dec(exactAmount), 4)` from `@tajwal/contracts`.
 */

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  return {
    employmentContractId: 'P5-PMW-CONTRACT',
    personId: 'P5-PMW-PERSON',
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
    // PD-359 cohort-form exact seconds; null in the contract form, so the pricers fall
    // back to the integer fields above. Additive only — no witness overrides them.
    restEntitlementRational: null,
    templateCode: 'daily_wage',
    parameters: {},
    ruleId: null,
    ruleSetId: 'P5-PMW-RULESET',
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

/** The pricer's own `exactAmount` brought to the line's 4 dp (INV-6's first truncation). */
function basic4(lines: EvaluatedLine[]): string {
  const line = lines.find((entry) => entry.lineType === 'basic')
  if (!line) throw new Error('pay-model-witness: the pricer returned no basic line')
  return truncate(new Dec(line.exactAmount), 4).toString()
}

type Witness = {
  /** The `pay_model` code the factory is asked for. */
  code: 'shifts' | 'daily_wage' | 'lump_sum' | 'all_or_prorate' | 'flat_cycle'
  label: string
  expected: string
  /** The formula, quoted from spec.md §2.3, with the stated inputs substituted. */
  arithmetic: string
  basicHours: number
  /** The STATED inputs the arithmetic reads — the contract rate, المطلوب, the parameters. */
  inputs: Partial<PayModelEvaluationInput>
}

const WITNESSES: readonly Witness[] = [
  {
    code: 'daily_wage',
    label: 'fixed_site_rate 14 / 8',
    expected: '420.0000',
    arithmetic: '240 h basic ÷ 8 × 14 JD = 30 days × 14',
    basicHours: 240,
    inputs: { templateCode: 'daily_wage', payRateKind: 'daily', payRate: '0.0000', parameters: { rate_source: 'fixed_site_rate', fixed_site_rate: '14.0000', day_divisor: 8 } },
  },
  {
    code: 'daily_wage',
    label: 'ratio 18/16',
    expected: '180.0000',
    arithmetic: '160 h × 18/16 = 160 × 1.125',
    basicHours: 160,
    inputs: { templateCode: 'daily_wage', payRateKind: 'hourly', payRate: '0.0000', parameters: { rate_source: 'ratio', ratio_numerator: '18.0000', ratio_denominator: '16.0000', day_divisor: 8 } },
  },
  {
    code: 'daily_wage',
    label: 'personal_hourly at 1.2500',
    expected: '200.0000',
    arithmetic: '160 h × 1.2500 = 200',
    basicHours: 160,
    inputs: { templateCode: 'daily_wage', payRateKind: 'hourly', payRate: '1.2500', parameters: { rate_source: 'personal_hourly', day_divisor: 8 } },
  },
  {
    code: 'daily_wage',
    label: 'salary_div_days 27 / 12 (Golden)',
    expected: '320.0000',
    arithmetic: '(192 h ÷ 12) × (540 ÷ 27) = 16 days × 20',
    basicHours: 192,
    inputs: { templateCode: 'daily_wage', payRateKind: 'monthly', payRate: '540.0000', parameters: { rate_source: 'salary_div_days', days_param: 27, day_divisor: 12 } },
  },
  {
    code: 'daily_wage',
    label: 'rate_div_12 (shutdown)',
    expected: '720.0000',
    arithmetic: '144 h × 60 ÷ 12',
    basicHours: 144,
    inputs: { templateCode: 'daily_wage', payRateKind: 'daily', payRate: '60.0000', parameters: { rate_source: 'rate_div_12', day_divisor: 12 } },
  },
  {
    code: 'daily_wage',
    label: 'personal_flat_day',
    expected: '520.0000',
    arithmetic: '208 h ÷ 8 = 26 days × 20',
    basicHours: 208,
    inputs: { templateCode: 'daily_wage', payRateKind: 'daily', payRate: '20.0000', parameters: { rate_source: 'personal_flat_day', day_divisor: 8 } },
  },
  {
    code: 'shifts',
    label: 'GAS1 156 h المطلوب',
    expected: '1923.0769',
    arithmetic: '150 h × 2000 ÷ 156 = 300000 ÷ 156 = 1923.076923…',
    basicHours: 150,
    inputs: { templateCode: 'shifts', attendanceType: 'شفتات', payRateKind: 'monthly', payRate: '2000.0000', requiredSeconds: hours(156), parameters: {} },
  },
  {
    code: 'shifts',
    label: 'GAS2 144 h المطلوب, full attendance',
    expected: '2000.0000',
    arithmetic: '144 h × 2000 ÷ 144 = 2000',
    basicHours: 144,
    inputs: { templateCode: 'shifts', attendanceType: 'شفتات', payRateKind: 'monthly', payRate: '2000.0000', requiredSeconds: hours(144), parameters: {} },
  },
  {
    code: 'shifts',
    label: 'Phosphate 168–204, full attendance at 168',
    expected: '2520.0000',
    arithmetic: '168 h × 2520 ÷ 168 = 2520',
    basicHours: 168,
    inputs: { templateCode: 'shifts', attendanceType: 'شفتات', payRateKind: 'monthly', payRate: '2520.0000', requiredSeconds: hours(168), parameters: {} },
  },
  {
    code: 'all_or_prorate',
    label: 'Tadamon T 260 — at the threshold',
    expected: '900.0000',
    arithmetic: 'hours 260 ≥ threshold 260 ⇒ full salary 900',
    basicHours: 260,
    inputs: { templateCode: 'all_or_prorate', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '900.0000', requiredSeconds: hours(260), parameters: { threshold_hours: '260.0000' } },
  },
  {
    code: 'all_or_prorate',
    label: 'Tadamon TT 310 — below the threshold',
    expected: '696.7741',
    arithmetic: '(basic 200 + friday 40) × 900 ÷ 310 = 240 × 900 ÷ 310 = 696.774193…',
    basicHours: 200,
    inputs: { templateCode: 'all_or_prorate', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '900.0000', requiredSeconds: hours(310), restEntitlementSeconds: hours(40), parameters: { threshold_hours: '310.0000' } },
  },
  {
    code: 'flat_cycle',
    label: 'shutdown hours × rate ÷ 12',
    expected: '400.0000',
    arithmetic: '120 h × 40 ÷ 12 = 400',
    basicHours: 120,
    inputs: { templateCode: 'flat_cycle', attendanceType: 'مقطوع', payRateKind: 'daily', payRate: '0.0000', personalDailyRate: '40.0000', parameters: { standard_day_hours: 12 } },
  },
  {
    code: 'lump_sum',
    label: 'مقطوع — fixed while service stands',
    expected: '500.0000',
    arithmetic: 'amount 500, no hour math (FR-EMP-4)',
    basicHours: 0,
    inputs: { templateCode: 'lump_sum', attendanceType: 'مقطوع', payRateKind: 'monthly', payRate: '500.0000', parameters: { amount: '500.0000' } },
  },
]

describe('pay-model witness — PD-380: the monthly identity is ONE division over the rational entitlement', () => {
  // 520 × (200 h + 40 h × 25/26) ÷ 248 h = 520 × 6200/26 ÷ 248 = 124000 ÷ 248 = 500 EXACTLY.
  // A pricer that first turns 40 × 25/26 h into a 40-digit decimal (low by 1e-38) and then
  // multiplies prices this at 499.9999… and cuts it to 499.9999 — the BR-7 defect the
  // phase-0 evaluator's single division avoided. The rational form keeps 500.0000.
  it('520 on the §4.5 month with one absence prices 500.0000, never 499.9999', () => {
    const pricer = createPayModelPricer('monthly')
    const lines = pricer.price(
      input({
        templateCode: 'monthly',
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '520.0000',
        parameters: { salary: '520.0000', denominator_hours_per_day: 8 },
        basicSeconds: hours(200),
        actualSeconds: hours(200),
        restEntitlementSeconds: 138461,
        restEntitlementRational: { gapSeconds: hours(40), workedSum: 25, availableSum: 26 },
      }),
    )
    expect(basic4(lines)).toBe('500.0000')
  })

  it('600 on the same month prices 576.9230 (PRD §4.5) and 600.0000 at perfect attendance (BR-7)', () => {
    const pricer = createPayModelPricer('monthly')
    const absent = pricer.price(
      input({
        templateCode: 'monthly',
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        parameters: { salary: '600.0000', denominator_hours_per_day: 8 },
        basicSeconds: hours(200),
        actualSeconds: hours(200),
        restEntitlementSeconds: 138461,
        restEntitlementRational: { gapSeconds: hours(40), workedSum: 25, availableSum: 26 },
      }),
    )
    expect(basic4(absent)).toBe('576.9230')
    const perfect = pricer.price(
      input({
        templateCode: 'monthly',
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        parameters: { salary: '600.0000', denominator_hours_per_day: 8 },
        basicSeconds: hours(208),
        actualSeconds: hours(208),
        restEntitlementSeconds: hours(40),
        restEntitlementRational: { gapSeconds: hours(40), workedSum: 26, availableSum: 26 },
      }),
    )
    expect(basic4(perfect)).toBe('600.0000')
  })
})

describe('pay-model witnesses — every corpus witness of spec.md §2.3 (gate.md:97, T06)', () => {
  for (const witness of WITNESSES) {
    it(`${witness.code} · ${witness.label}: ${witness.expected}`, () => {
      const pricer = createPayModelPricer(witness.code)
      const lines = pricer.price(
        input({ ...witness.inputs, basicSeconds: hours(witness.basicHours), actualSeconds: hours(witness.basicHours) }),
      )
      expect(basic4(lines), `${witness.arithmetic} (spec.md:419-428)`).toBe(witness.expected)
    })
  }
})

describe('premium witnesses — spec §2.4 through the evaluator (PD-383: the ot_rule denominators are ratios of the basic one)', () => {
  const CTX = { actorId: 'p5-pmw', actorRole: 'system', realm: 'staff' as const, requestId: 'p5-pmw-premiums' }
  const OT_MULTIPLIER = {
    enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.0000',
    premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, variant: 'multiplier', multiplier: '1.2500', base_override: null,
  }
  const OT_FLAT = { ...OT_MULTIPLIER, variant: 'flat_per_hour', premium_flat_hourly: '1.0000' }

  function monthly600(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
    return input({
      templateCode: 'monthly', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      parameters: { salary: '600.0000', denominator_hours_per_day: 8 },
      basicSeconds: hours(208), restEntitlementSeconds: hours(40),
      restEntitlementRational: { gapSeconds: hours(40), workedSum: 26, availableSum: 26 },
      ...overrides,
    })
  }
  const amountOf = (lines: readonly { lineType: string; hourClass: string | null; amount: string }[], lineType: string, hourClass?: string) =>
    lines.find((l) => l.lineType === lineType && (hourClass === undefined || l.hourClass === hourClass))?.amount

  it('10 h authorised OT on monthly 600 at ×1.25 = 600 ÷ 248 × 10 × 1.25 = 30.2419', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      monthly600({ overtimeSeconds: hours(10), authorisedOvertimeSeconds: hours(10), actualSeconds: hours(218), otRuleParameters: OT_MULTIPLIER }),
      CTX,
    )
    expect(amountOf(lines, 'overtime', 'overtime')).toBe('30.2419')
    expect(amountOf(lines, 'basic')).toBe('600.0000')
  })

  it('flat 1 JD/h (GAS/JPMC daily): 10 h ⇒ 10.0000, and 4 h unauthorised is a zero informational line when the gate is on', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      monthly600({ overtimeSeconds: hours(14), authorisedOvertimeSeconds: hours(10), unauthorisedOvertimeSeconds: hours(4), actualSeconds: hours(222), otRuleParameters: OT_FLAT, authorisationGateOff: false }),
      CTX,
    )
    expect(amountOf(lines, 'overtime', 'overtime')).toBe('10.0000')
    expect(amountOf(lines, 'overtime', 'unauthorised_overtime')).toBe('0.0000')
  })

  it('the gate off (PD-13) prices the unauthorised hours as authorised: 14 h × 1.00 = 14.0000, no informational line', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      monthly600({ overtimeSeconds: hours(14), authorisedOvertimeSeconds: hours(10), unauthorisedOvertimeSeconds: hours(4), actualSeconds: hours(222), otRuleParameters: OT_FLAT, authorisationGateOff: true }),
      CTX,
    )
    expect(amountOf(lines, 'overtime', 'overtime')).toBe('14.0000')
    expect(lines.some((l) => l.hourClass === 'unauthorised_overtime')).toBe(false)
  })

  it('rest-day and holiday work price on the BASIC hourly × their multipliers: 8 h × 600/248 × 1.5 = 29.0322', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      monthly600({ restDaySeconds: hours(8), holidaySeconds: hours(8), actualSeconds: hours(224), restDayMultiplier: '1.5000', phMultiplier: '1.5000', otRuleParameters: OT_MULTIPLIER }),
      CTX,
    )
    expect(amountOf(lines, 'rest_day_work')).toBe('29.0322')
    expect(amountOf(lines, 'holiday_work')).toBe('29.0322')
  })

  it('monthly rest preserves the pre-G-80 override base on 7466b04d pending an owner ruling', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      monthly600({
        restDaySeconds: hours(8),
        actualSeconds: hours(216),
        restDayMultiplier: '1.0000',
        otRuleParameters: { ...OT_MULTIPLIER, base_override: '290.0000' },
      }),
      CTX,
    )
    const rest = lines.find((line) => line.lineType === 'rest_day_work')!

    // On 7466b04d, basicHourlyOn(monthly, OT rule, 8 × 31) was 290 ÷ 248.
    // Eight rest hours at ×1 truncate to 9.3548 JD.
    expect(rest.unitRate).toBe('1.16935483870967741935')
    expect(rest.amount).toBe('9.3548')
  })

  it('G-80 · daily rest uses the personal rate and rest rule; the OT override stays on OT only', async () => {
    const g80Input = input({
        attendanceType: 'يوميات',
        payRateKind: 'daily',
        payRate: '450.0000',
        templateCode: 'daily_wage',
        parameters: {
          day_divisor: 12,
          rate_source: 'salary_div_days',
          fixed_site_rate: '1.0000',
          ratio_numerator: '1.0000',
          ratio_denominator: '1.0000',
          days_param: 27,
        },
        ruleId: 'G80-OT-RULE',
        restDayRuleId: 'G80-REST-RULE',
        restDaySeconds: hours(8),
        restDayMultiplier: '1.0000',
        overtimeSeconds: hours(1),
        authorisedOvertimeSeconds: hours(1),
        actualSeconds: hours(9),
        otRuleParameters: { ...OT_MULTIPLIER, base_override: '290.0000' },
      })
    const { lines } = await createPayrollEvaluator().evaluate(g80Input, CTX)
    const rest = lines.find((line) => line.lineType === 'rest_day_work')!
    const overtime = lines.find((line) => line.lineType === 'overtime' && line.hourClass === 'overtime')!

    // Golden D11–D13: 8 h × (450 ÷ 27 ÷ 12) × 1.0 = 11.1111 JOD.
    expect(rest.unitRate).toBe('1.38888888888888888888')
    expect(rest.amount).toBe('11.1111')
    expect(rest.ruleId).toBe('G80-REST-RULE')
    // OT still uses its own override: 1 h × (290 ÷ (8 × 31)) × 1.25.
    expect(overtime.unitRate).toBe('1.16935483870967741935')
    expect(overtime.amount).toBe('1.4616')
    expect(overtime.ruleId).toBe('G80-OT-RULE')
  })

  it('INV-16: a premium denominator ratio above the basic one (GAS 248 against 156) is refused', async () => {
    await expect(
      createPayrollEvaluator().evaluate(
        monthly600({ overtimeSeconds: hours(1), authorisedOvertimeSeconds: hours(1), actualSeconds: hours(209), otRuleParameters: { ...OT_MULTIPLIER, basic_denominator: '156.0000', premium_denominator: '248.0000' } }),
        CTX,
      ),
    ).rejects.toThrow(/INV-16/)
  })
})
