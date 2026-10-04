import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { line, money, scale20 } from './common.js'

/** Paid attendance cannot be priced when the contract-period denominator is zero. */
export class RequiredSecondsZeroError extends RangeError {
  constructor(employmentContractId: string) {
    super(
      `pay_model.shifts: المطلوب (requiredSeconds) is zero for contract ` +
        `${employmentContractId} — the basic denominator is missing (BR-3)`,
    )
    this.name = 'RequiredSecondsZeroError'
  }
}

/**
 * `pay_model.shifts` (spec §2.3, BR-3).
 *
 *   exact = basic_seconds × salary ÷ المطلوب_seconds
 *
 * BR-3: المطلوب (`requiredSeconds`, phase 2's projection — PH-exclusive) is the basic
 * denominator, and it is ALSO the default premium denominator. PD-676: with no paid
 * attendance, a zero denominator emits the ordinary zero-valued basic line without an
 * hourly rate; paid attendance still throws a local error naming the contract rather than
 * dividing by zero.
 *
 * BR-23: shifts receives no rest entitlement — there is no rest line.
 */
export function createShiftsPricer(): PayModelPricer {
  return {
    code: 'shifts',
    price(input: PayModelEvaluationInput) {
      const salary = money(input)
      if (input.requiredSeconds === 0) {
        if (input.actualSeconds !== 0) {
          throw new RequiredSecondsZeroError(input.employmentContractId)
        }
        // Match an ordinary no-attendance slice's computed zero basic line. There is no
        // denominator from which to invent a unit rate, so keep it null.
        return [
          line({
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: input.basicSeconds,
            unitRate: null,
            exactAmount: '0',
            ruleId: input.ruleId,
          }),
        ]
      }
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
