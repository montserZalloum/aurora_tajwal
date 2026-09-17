import { Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { HOUR, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  createPayModelPricer,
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
