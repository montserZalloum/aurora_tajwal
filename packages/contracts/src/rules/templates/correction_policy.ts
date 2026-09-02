import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * How a wrong invoice is corrected (DD-18): the correction lands as an adjustment
 * on the next period's invoice rather than rewriting a sent one.
 */
export const correctionPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  policy: z.enum(['next_period_adjustment']).default('next_period_adjustment'),
})
export type CorrectionPolicyParameters = z.infer<typeof correctionPolicyParameters>
