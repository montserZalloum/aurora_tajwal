import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { line, money, scale20 } from './common.js'

/**
 * `pay_model.shifts` (spec §2.3, BR-3).
 *
 *   exact = basic_seconds × salary ÷ المطلوب_seconds
 *
 * BR-3: المطلوب (`requiredSeconds`, phase 2's projection — PH-exclusive) is the basic
 * denominator, and it is ALSO the default premium denominator. `requiredSeconds = 0` is a
 * configuration the model cannot price; it throws a local error naming the contract
 * rather than dividing by zero and paying an infinity.
 *
 * BR-23: shifts receives no rest entitlement — there is no rest line.
 */
export function createShiftsPricer(): PayModelPricer {
  return {
    code: 'shifts',
    price(input: PayModelEvaluationInput) {
      if (input.requiredSeconds === 0) {
        throw new RangeError(
          `pay_model.shifts: المطلوب (requiredSeconds) is zero for contract ` +
            `${input.employmentContractId} — the basic denominator is missing (BR-3)`,
        )
      }
      const salary = money(input)
      const exact = salary.mul(input.basicSeconds).div(input.requiredSeconds)
      // PD-355 / FIX-05: the per-HOUR rate — salary ÷ المطلوب in hours.
      const hourly = salary.mul(3600).div(input.requiredSeconds)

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
