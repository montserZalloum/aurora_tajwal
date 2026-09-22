import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Where billing takes its overtime hours from (spec §3): `from_classification`
 * reads the classification result, so the invoice and the payslip read the same
 * buckets; `by_checkout_time` declares that billing's OT comes from a
 * `checkout_threshold` classification source's output (§2.4). The two kinds resolve
 * together, and the completeness pairing that rejects a `checkout_threshold` source
 * without a `by_checkout_time` OT rule lands with the source evaluator (T06).
 */
export const billingOtParameters = z.strictObject({
  enabled: templateEnabled,
  source: z.enum(['from_classification', 'by_checkout_time']).default('from_classification'),
})
export type BillingOtParameters = z.infer<typeof billingOtParameters>
