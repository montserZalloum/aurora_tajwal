import { Dec, otRuleParameters, type DecimalValue, type OtRuleParameters } from '@tajwal/contracts'
import type { EvaluatedLine, PayModelEvaluationInput } from '../index.js'
import { dailyWageBasicHourly } from './pay-model/index.js'
import { line, money, parseParameters, scale20 } from './pay-model/common.js'

/**
 * §2.4's premium lines (BR-2, BR-3, PD-13, INV-16).
 *
 *   overtime      = authorised_overtime_hours × basic_hourly_on(premium_denominator) × ot_rule
 *   rest_day_work = rest_day_hours × personal_basic_hourly × rest_day_multiplier
 *   holiday_work  = holiday_hours × personal_basic_hourly × ph_multiplier
 *
 * `basic_hourly_on(d)` = salary ÷ d for monthly/shifts, the day rate ÷ divisor for
 * daily-wage. Overtime rides the PREMIUM denominator. Monthly/shifts rest and holiday work
 * keep their existing `basicHourlyOn(input, ot, basicDenominator)` behavior while G-37/G-39
 * remain open. For daily-wage rest/holiday only, drop `ot_rule.base_override` and use the
 * person's rate, per requirements.md:180 / PD-438. The override continues to price OT; on a
 * daily-wage contract its 290 uses the statutory 8 h × calendar-day denominator (PD-404).
 *
 * PD-13: when the authorisation gate is off for the period, the unauthorised seconds are
 * priced as authorised (the trace says `gate: off (historical)`); otherwise they are an
 * INFORMATION-aware zero line, never a premium — the queue item blocks the close.
 *
 * INV-16 at run time: a premium denominator above the basic denominator is a halt. The
 * error carries both denominators and the cohort's rule id; the run maps it to a
 * per-subject halt.
 */

/** INV-16's run-time halt (spec §2.4). Exported so the run can recognise it by class. */
export class PremiumDenominatorInversion extends Error {
  readonly basicDenominator: string
  readonly premiumDenominator: string
  readonly ruleId: string | null

  constructor(basicDenominator: string, premiumDenominator: string, ruleId: string | null) {
    super(
      `INV-16: premium denominator ${premiumDenominator} exceeds the basic denominator ` +
        `${basicDenominator} (rule ${ruleId ?? 'unknown'}) — a premium hour may not cost less ` +
        'than a basic one',
    )
    this.name = 'PremiumDenominatorInversion'
    this.basicDenominator = basicDenominator
    this.premiumDenominator = premiumDenominator
    this.ruleId = ruleId
  }
}

/** The `ot_rule` parameters parsed strictly, dropping keys the schema does not declare. */
function parseOtRule(parameters: Record<string, unknown>): OtRuleParameters {
  const shape = (otRuleParameters as unknown as { shape?: Record<string, unknown> }).shape ?? {}
  const known: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(parameters)) {
    if (key in shape) known[key] = value
  }
  return otRuleParameters.parse(known)
}

/** The BASIC denominator in hours: what rest/holiday work divide the salary by. */
function basicDenominatorHours(input: PayModelEvaluationInput): DecimalValue {
  switch (input.templateCode) {
    case 'monthly': {
      const parameters = parseParameters<{ denominator_hours_per_day: number }>(
        'monthly',
        input.parameters,
      )
      return new Dec(parameters.denominator_hours_per_day).mul(input.calendarDays)
    }
    case 'shifts':
      return new Dec(input.requiredSeconds).div(3600)
    default:
      return new Dec(1)
  }
}

/**
 * PD-404 (P5-FIX-05 b): `base_override` is a SALARY-shaped base — Golden's 290 — and a
 * daily-wage contract has no salary denominator of its own, so the override is priced on
 * the statutory 8-hour day over the period's calendar days (290 ÷ 248 in May), exactly as
 * the file prices every cohort's overtime (`hours × 290/248 × 1.25`). The daily-wage
 * `d` is the ratio-scaled 1 (see `premiumDenominatorHours`), so it still carries the
 * ot_rule's premium/basic ratio.
 */
const STATUTORY_DAY_HOURS = 8

/** `basic_hourly_on(d)`: salary ÷ d for monthly/shifts, the day rate ÷ divisor for daily-wage. */
function basicHourlyOn(input: PayModelEvaluationInput, ot: OtRuleParameters, d: DecimalValue): DecimalValue {
  if (input.templateCode === 'daily_wage') {
    if (ot.base_override == null) return dailyWageBasicHourly(input)
    return new Dec(ot.base_override).div(new Dec(STATUTORY_DAY_HOURS).mul(input.calendarDays).mul(d))
  }
  const numerator = ot.base_override != null ? new Dec(ot.base_override) : money(input)
  return numerator.div(d)
}

/** Whether a pay model prices premiums at all (BR-20 flat_cycle; lump_sum is documentation). */
function premiumDenominatorHours(
  input: PayModelEvaluationInput,
  ot: OtRuleParameters,
  basicDenominator: DecimalValue,
): DecimalValue {
  if (input.templateCode === 'shifts') {
    const shifts = parseParameters<{
      premium_denominator_source: 'basic' | 'parameter'
      premium_denominator_hours: string
    }>('shifts', input.parameters)
    if (shifts.premium_denominator_source === 'parameter' && new Dec(shifts.premium_denominator_hours).greaterThan(0)) {
      return new Dec(shifts.premium_denominator_hours)
    }
  }
  const basicRatio = new Dec(ot.basic_denominator)
  if (basicRatio.isZero()) return basicDenominator
  return basicDenominator.mul(new Dec(ot.premium_denominator)).div(basicRatio)
}

function pricesPremiums(input: PayModelEvaluationInput): boolean {
  return input.templateCode !== 'flat_cycle' && input.templateCode !== 'lump_sum'
}

export function buildPremiumLines(input: PayModelEvaluationInput): EvaluatedLine[] {
  if (!pricesPremiums(input)) return []

  const ot = input.otRuleParameters ? parseOtRule(input.otRuleParameters) : null
  if (ot) {
    if (new Dec(ot.premium_denominator).greaterThan(new Dec(ot.basic_denominator))) {
      throw new PremiumDenominatorInversion(
        ot.basic_denominator,
        ot.premium_denominator,
        input.ruleId,
      )
    }
  }

  const lines: EvaluatedLine[] = []
  const basicDenominator = basicDenominatorHours(input)
  const basicHourly = input.templateCode === 'daily_wage'
    ? dailyWageBasicHourly(input)
    : basicHourlyOn(input, ot ?? emptyOt(), basicDenominator)
  // PD-383: the ot_rule's two denominators are RATIOS relative to the pay model's basic
  // denominator (phase 0 shipped both at 1.0000 — «the shape of a flat contract»), so the
  // premium denominator in HOURS is basic × premium_denominator ÷ basic_denominator: the
  // defaults put every premium on the basic denominator (BR-3), and GAS's inverted file
  // (premiums on 248 against basic 156) is a ratio above 1 that INV-16 refuses above. The
  // shifts model's own `premium_denominator_source = 'parameter'` names the hours directly.
  const premiumDenominator = premiumDenominatorHours(input, ot ?? emptyOt(), basicDenominator)

  // The authorised overtime second total (PD-13: gate off ⇒ all of it is authorised).
  const authorisedSeconds = input.authorisationGateOff
    ? input.authorisedOvertimeSeconds + input.unauthorisedOvertimeSeconds
    : input.authorisedOvertimeSeconds

  if (ot && ot.enabled && authorisedSeconds > 0 && ot.variant !== 'none' && ot.variant !== 'manual_amount') {
    const premiumHourly = basicHourlyOn(input, ot, premiumDenominator)
    const hours = new Dec(authorisedSeconds).div(3600)
    let exact: DecimalValue
    let unitRate: DecimalValue
    switch (ot.variant) {
      case 'flat_per_hour':
        exact = hours.mul(ot.premium_flat_hourly)
        unitRate = new Dec(ot.premium_flat_hourly)
        break
      case 'same_rate':
        exact = hours.mul(premiumHourly)
        unitRate = premiumHourly
        break
      default:
        exact = hours.mul(premiumHourly).mul(ot.multiplier)
        unitRate = premiumHourly
        break
    }
    lines.push(
      line({
        lineType: 'overtime',
        hourClass: 'overtime',
        quantitySeconds: authorisedSeconds,
        unitRate: scale20(unitRate),
        exactAmount: exact.toString(),
        ruleId: input.ruleId,
      }),
    )
  }

  // The informational half: unauthorised OT that the gate did NOT absorb.
  if (!input.authorisationGateOff && input.unauthorisedOvertimeSeconds > 0) {
    lines.push(
      line({
        lineType: 'overtime',
        hourClass: 'unauthorised_overtime',
        quantitySeconds: input.unauthorisedOvertimeSeconds,
        unitRate: null,
        exactAmount: '0',
        ruleId: input.ruleId,
      }),
    )
  }

  if (input.restDaySeconds > 0 && (input.restDayMultiplier != null || input.restDayFlatHourly != null)) {
    const hours = new Dec(input.restDaySeconds).div(3600)
    const flatHourly = input.restDayFlatHourly
    lines.push(
      line({
        lineType: 'rest_day_work',
        hourClass: 'rest_day',
        quantitySeconds: input.restDaySeconds,
        unitRate: flatHourly == null ? scale20(basicHourly) : scale20(new Dec(flatHourly)),
        exactAmount: flatHourly == null
          ? hours.mul(basicHourly).mul(new Dec(input.restDayMultiplier!)).toString()
          : hours.mul(new Dec(flatHourly)).toString(),
        ruleId: input.restDayRuleId ?? input.ruleId,
      }),
    )
  }

  if (input.holidaySeconds > 0 && input.phMultiplier != null) {
    const hours = new Dec(input.holidaySeconds).div(3600)
    lines.push(
      line({
        lineType: 'holiday_work',
        hourClass: 'holiday',
        quantitySeconds: input.holidaySeconds,
        unitRate: scale20(basicHourly),
        exactAmount: hours.mul(basicHourly).mul(new Dec(input.phMultiplier)).toString(),
        ruleId: input.ruleId,
      }),
    )
  }

  return lines
}

/** A neutral `ot_rule` when none resolved: preserves the default premium denominator ratios. */
function emptyOt(): OtRuleParameters {
  return {
    enabled: true,
    basic_denominator: '1.0000',
    premium_denominator: '1.0000',
    basic_hourly: '1.0000',
    premium_flat_hourly: '1.7500',
    ot_base_includes_allowances: false,
    variant: 'none',
    multiplier: '1.2500',
    base_override: null,
  }
}
