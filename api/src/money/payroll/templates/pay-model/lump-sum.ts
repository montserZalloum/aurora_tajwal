import { Dec } from '@tajwal/contracts'
import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { line, parseParameters } from './common.js'

/**
 * `pay_model.lump_sum` (مقطوع, FR-EMP-4, spec §2.3): a fixed amount while service
 * stands. Punches are documentation only, so the line carries no quantity and no hour
 * class — `amount` is the parameter, exactly.
 */
export function createLumpSumPricer(): PayModelPricer {
  return {
    code: 'lump_sum',
    price(input: PayModelEvaluationInput) {
      const parameters = parseParameters<{ amount: string }>('lump_sum', input.parameters)
      return [
        line({
          lineType: 'basic',
          hourClass: null,
          quantitySeconds: null,
          unitRate: null,
          exactAmount: new Dec(parameters.amount).toString(),
          ruleId: input.ruleId,
        }),
      ]
    },
  }
}
