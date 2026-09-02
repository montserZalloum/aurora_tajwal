import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Where billing takes its overtime hours from (spec §3): the classification
 * result, so the invoice and the payslip read the same buckets.
 */
export const billingOtParameters = z.strictObject({
  enabled: templateEnabled,
  source: z.enum(['from_classification']).default('from_classification'),
})
export type BillingOtParameters = z.infer<typeof billingOtParameters>
