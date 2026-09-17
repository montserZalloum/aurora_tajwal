import { Dec, type DecimalValue } from '@tajwal/contracts'
import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { hoursOf, line, money, parseParameters, scale20 } from './common.js'

/**
 * `pay_model.daily_wage` (spec §2.3) — the six `rate_source` variants, verbatim:
 *
 *   fixed_site_rate  (basic ÷ (day_divisor × 3600)) × parameter
 *   ratio            basic ÷ 3600 × numerator ÷ denominator
 *   personal_hourly  basic ÷ 3600 × employment_contract.pay_rate
 *   salary_div_days  (basic ÷ (day_divisor × 3600)) × pay_rate ÷ days_param
 *   rate_div_12      basic ÷ 3600 × pay_rate ÷ 12
 *   personal_flat_day (basic ÷ (day_divisor × 3600)) × pay_rate
 */

type DailyWageParameters = {
  day_divisor: number
  rate_source:
    | 'fixed_site_rate'
    | 'ratio'
    | 'personal_hourly'
    | 'salary_div_days'
    | 'rate_div_12'
    | 'personal_flat_day'
  fixed_site_rate: string
  ratio_numerator: string
  ratio_denominator: string
  days_param: number
}

/** The per-HOUR basic rate of a daily-wage contract — premiums price on it (spec §2.4). */
export function dailyWageBasicHourly(input: PayModelEvaluationInput): DecimalValue {
  const parameters = parseParameters<DailyWageParameters>('daily_wage', input.parameters)
  const divisor = new Dec(parameters.day_divisor)
  switch (parameters.rate_source) {
    case 'fixed_site_rate':
      return new Dec(parameters.fixed_site_rate).div(divisor)
    case 'ratio':
      return new Dec(parameters.ratio_numerator).div(parameters.ratio_denominator)
    case 'personal_hourly':
      return money(input)
    case 'salary_div_days':
      // (salary ÷ days) is the DAY rate; the hour is that over the day divisor (Golden:
      // 500 ÷ 27 ÷ 12) — the pricer's own `basicHours ÷ divisor × salary ÷ days` (FIX-05 a).
      return money(input).div(parameters.days_param).div(divisor)
    case 'rate_div_12':
      return money(input).div(12)
    case 'personal_flat_day':
      return money(input).div(divisor)
  }
}

export function createDailyWagePricer(): PayModelPricer {
  return {
    code: 'daily_wage',
    price(input: PayModelEvaluationInput) {
      const parameters = parseParameters<DailyWageParameters>('daily_wage', input.parameters)
      const basicHours = hoursOf(input.basicSeconds)
      const divisor = new Dec(parameters.day_divisor)
      let exact: DecimalValue
      switch (parameters.rate_source) {
        case 'fixed_site_rate':
          exact = basicHours.div(divisor).mul(parameters.fixed_site_rate)
          break
        case 'ratio':
          exact = basicHours.mul(parameters.ratio_numerator).div(parameters.ratio_denominator)
          break
        case 'personal_hourly':
          exact = basicHours.mul(money(input))
          break
        case 'salary_div_days':
          exact = basicHours.div(divisor).mul(money(input)).div(parameters.days_param)
          break
        case 'rate_div_12':
          exact = basicHours.mul(money(input)).div(12)
          break
        case 'personal_flat_day':
          exact = basicHours.div(divisor).mul(money(input))
          break
      }
      // PD-355 / FIX-05: the per-HOUR rate is the variant's own (the premiums price on it).
      const hourly = dailyWageBasicHourly(input)

      return [
        line({
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: input.basicSeconds,
          unitRate: scale20(hourly),
          exactAmount: exact.toString(),
          ruleId: input.ruleId,
        }),
      ]
    },
  }
}
