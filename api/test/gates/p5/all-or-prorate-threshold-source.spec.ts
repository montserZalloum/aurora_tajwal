import { Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { HOUR, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  createPayModelPricer,
  type EvaluatedLine,
  type PayModelEvaluationInput,
} from '../../../src/money/payroll/index.js'

/**
 * `P5-FIX-20` — PD-432: `pay_model.all_or_prorate` takes its threshold from the contract's
 * pattern when `threshold_source = 'pattern'` (the new parameter; `stored` keeps
 * `threshold_hours`, the shipped default).
 *
 * Sources, line by line:
 *   · DECISIONS.md PD-432 — «`pay_model.all_or_prorate` takes its threshold from the
 *     contract's pattern when `threshold_source = 'pattern'` … Tadamon's file rule
 *     is `AV = IF(AK ≥ AL, salary, (AM+AQ) × salary ÷ AL)` with AL = the pattern's OWN
 *     hours (T 260 / TT 310 / A 300 / BB 210)». The BB witness: عودة يوسف الذنيبات,
 *     pattern BB, 210 of 210 h worked, salary 550 ⇒ the file pays the FULL 550.
 *   · spec.md:425 — `all_or_prorate` | `threshold_hours` (validated against المطلوب at
 *     dry run, §3.2.3) | full salary if `hours ≥ threshold` else `(basic + friday) ×
 *     salary ÷ المطلوب` | Tadamon (T 260 / TT 310).
 *   · `07-tadamon/profile.json → templates.pay_model.parameters.threshold_hours`:
 *     "pattern hours (T 260 / TT 310 / A 300 / BB 210)".
 *   · PD-380 — one final division over integers, never a pre-divided rational.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** On HEAD the new key is dropped by `parseParameters`
 *   (it is not a declared key yet), so `threshold_hours` defaults to `0.0000` and every
 *   below-threshold case pays the full salary: (b) and the zero-denominator halt fail on
 *   the value / the missing throw, not on a missing symbol.
 * - **Reaches the writer.** `createPayModelPricer('all_or_prorate')` IS the writer.
 * - **Golden not from the SUT.** Every expected string is hand-computed from the cited
 *   formula, at 4 dp (truncated, never rounded — INV-6) and at 20 dp.
 * - **Negative control is reachable.** (c) keeps `threshold_source: 'stored'` and pins
 *   that the shipped behaviour is unchanged.
 * - **Pins sourced.** PD-432, spec.md:425, the tadamon profile.
 * - **Tenancy probe: N/A.** No route, no entity-scoped read.
 *
 * MONEY IS NOT COMPUTED IN JS — the expected strings are literals; the result is brought
 * to 4 dp with `truncate(new Dec(exactAmount), 4)` and to 20 dp with `Dec.ROUND_DOWN`.
 */

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  return {
    employmentContractId: 'P5-AOP-CONTRACT',
    personId: 'P5-AOP-PERSON',
    periodRef: P5_PERIOD_MAY,
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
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
    templateCode: 'all_or_prorate',
    parameters: {},
    ruleId: null,
    ruleSetId: 'P5-AOP-RULESET',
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

function basicLine(lines: EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((entry) => entry.lineType === 'basic')
  if (!line) throw new Error('all-or-prorate-threshold-source: the pricer returned no basic line')
  return line
}

/** The pricer's own `exactAmount` brought to the line's 4 dp (INV-6's first truncation). */
function basic4(lines: EvaluatedLine[]): string {
  return truncate(new Dec(basicLine(lines).exactAmount), 4).toString()
}

/** The exact division's 40-digit result brought to 20 dp for the readable pin. */
function exact20(lines: EvaluatedLine[]): string {
  const rendered = new Dec(basicLine(lines).exactAmount).toDecimalPlaces(20, Dec.ROUND_DOWN).toString()
  const [whole, fraction = ''] = rendered.split('.')
  return `${whole}.${fraction.padEnd(20, '0')}`
}

function price(overrides: Partial<PayModelEvaluationInput>): EvaluatedLine[] {
  return createPayModelPricer('all_or_prorate').price(input(overrides))
}

describe('P5-FIX-20 · all_or_prorate threshold_source (PD-432, spec.md:425)', () => {
  it('(a) pattern · pattern 210: 210 of 210 worked pays the full salary 550.0000', () => {
    // عودة يوسف الذنيبات (pattern BB, 10 h × 21 days = 210 h), salary 550.
    const lines = price({
      payRate: '550.0000',
      requiredSeconds: hours(210),
      basicSeconds: hours(210),
      actualSeconds: hours(210),
      parameters: { threshold_source: 'pattern' },
    })
    expect(basic4(lines), 'hours 210 ≥ المطلوب 210 ⇒ full salary 550').toBe('550.0000')
  })

  it('(b) pattern · 200 of 210 worked: 200 × 550 ÷ 210 = 523.809523…, cut to 523.8095', () => {
    const lines = price({
      payRate: '550.0000',
      requiredSeconds: hours(210),
      basicSeconds: hours(200),
      actualSeconds: hours(200),
      parameters: { threshold_source: 'pattern' },
    })
    expect(basic4(lines), '200 × 550 ÷ 210 = 110000 ÷ 210').toBe('523.8095')
    expect(exact20(lines), 'the ONE final division at 20 dp').toBe('523.80952380952380952380')
  })

  it('(c) stored (PD-432 default) · 260 threshold, المطلوب 252: 210 × 550 ÷ 252 = 458.3333…', () => {
    // A 12 h day × 21 work days = 252 h (the engine's current المطلوب — step 5 of the brief).
    const lines = price({
      payRate: '550.0000',
      requiredSeconds: hours(252),
      basicSeconds: hours(210),
      actualSeconds: hours(210),
      parameters: { threshold_hours: '260.0000', threshold_source: 'stored' },
    })
    expect(basic4(lines), '210 < 260 ⇒ (210 + 0) × 550 ÷ 252').toBe('458.3333')
    expect(exact20(lines)).toBe('458.33333333333333333333')
  })

  it('(c′) omitting threshold_source is the same `stored` default', () => {
    const lines = price({
      payRate: '550.0000',
      requiredSeconds: hours(252),
      basicSeconds: hours(210),
      actualSeconds: hours(210),
      parameters: { threshold_hours: '260.0000' },
    })
    expect(basic4(lines)).toBe('458.3333')
  })

  it('pattern with a zero المطلوب is the missing-denominator RangeError, never a silent full salary', () => {
    expect(() =>
      price({
        payRate: '550.0000',
        requiredSeconds: 0,
        basicSeconds: hours(210),
        actualSeconds: hours(210),
        parameters: { threshold_source: 'pattern' },
      }),
    ).toThrow(RangeError)
  })
})
