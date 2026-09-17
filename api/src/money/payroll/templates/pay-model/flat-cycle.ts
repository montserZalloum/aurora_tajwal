import { Dec } from '@tajwal/contracts'
import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { hoursOf, line, parseParameters, scale20 } from './common.js'

/**
 * `pay_model.flat_cycle` (spec §2.3, BR-20).
 *
 *   exact = basic_hours × personal_daily_rate ÷ standard_day_hours
 *
 * The rate is the PERSONAL rate on `pay_cycle_participation.personal_daily_rate` (the
 * shutdown's J3 memo), never an occupational contract rate. A cycle row without its rate
 * is J3's «missing source document»: the pricer throws a local error naming the contract
 * rather than paying zero for want of a paper trail. BR-20: no premiums — classification
 * still ran, and the plain-rate OT hours are a reported figure, not a priced line.
 */
export function createFlatCyclePricer(): PayModelPricer {
  return {
    code: 'flat_cycle',
    price(input: PayModelEvaluationInput) {
      const parameters = parseParameters<{ standard_day_hours: number }>(
        'flat_cycle',
        input.parameters,
      )
      if (input.personalDailyRate === null) {
        throw new Error(
          `pay_model.flat_cycle: contract ${input.employmentContractId} has no personal ` +
            'daily rate on its cycle participation — a shutdown row without its rate memo ' +
            'is a missing source document (J3, BR-20), not a zero',
        )
      }
      const rate = new Dec(input.personalDailyRate)
      const standardDay = new Dec(parameters.standard_day_hours)
      const exact = hoursOf(input.basicSeconds).mul(rate).div(standardDay)
      // PD-355 / FIX-05: the per-HOUR rate — the day rate over the standard day.
      const perHour = rate.div(standardDay)

      return [
        line({
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: input.basicSeconds,
          unitRate: scale20(perHour),
          exactAmount: exact.toString(),
          ruleId: input.ruleId,
        }),
      ]
    },
  }
}
