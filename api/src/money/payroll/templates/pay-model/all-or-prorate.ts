import { Dec, type DecimalValue } from '@tajwal/contracts'
import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { entitledRational, line, money, parseParameters, scale20 } from './common.js'

/**
 * `pay_model.all_or_prorate` (spec §2.3, Tadamon T 260 / TT 310).
 *
 *   hours = (basic + rest_entitlement) ÷ 3600
 *   hours ≥ threshold_hours ⇒ full salary
 *   else                    ⇒ hours × salary ÷ (المطلوب ÷ 3600)
 *
 * `threshold_hours` is the ONE stored required-hours number; spec §3.2.3's dry run
 * validates it against المطلوب. BR-7's completion condition reaches the full salary here
 * too: at the threshold the branch pays `salary` exactly, never a proration of it.
 */
export function createAllOrProratePricer(): PayModelPricer {
  return {
    code: 'all_or_prorate',
    price(input: PayModelEvaluationInput) {
      const parameters = parseParameters<{ threshold_hours: string }>(
        'all_or_prorate',
        input.parameters,
      )
      // PD-380: the entitlement as a rational, folded into the comparison and the division.
      const rest = entitledRational(input)
      const totalSecondsNumerator = new Dec(input.basicSeconds).mul(rest.denominator).add(rest.numerator)
      const threshold = new Dec(parameters.threshold_hours)
      const salary = money(input)
      // hours ≥ threshold ⇔ (basic × den + num) ≥ threshold × 3600 × den
      const atOrAbove = totalSecondsNumerator.greaterThanOrEqualTo(threshold.mul(3600).mul(rest.denominator))

      let exact: DecimalValue
      if (atOrAbove) {
        exact = salary
      } else {
        if (input.requiredSeconds === 0) {
          throw new RangeError(
            `pay_model.all_or_prorate: المطلوب (requiredSeconds) is zero for contract ` +
              `${input.employmentContractId} — the denominator is missing`,
          )
        }
        // ONE division: (basic × den + num) × salary ÷ (required × den)
        exact = totalSecondsNumerator.mul(salary).div(new Dec(input.requiredSeconds).mul(rest.denominator))
      }
      const quantitySeconds = input.basicSeconds + input.restEntitlementSeconds
      // PD-355 / FIX-05: the per-HOUR rate the line's quantity multiplies to its exact.
      const perHour = quantitySeconds === 0 ? new Dec(0) : exact.mul(3600).div(quantitySeconds)

      return [
        line({
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds,
          unitRate: scale20(perHour),
          exactAmount: exact.toString(),
          ruleId: input.ruleId,
        }),
      ]
    },
  }
}
