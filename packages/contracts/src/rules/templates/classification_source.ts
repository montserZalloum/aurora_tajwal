import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Where classification takes its truth from (PD-11): `roster_comparison` in the
 * phases that compare punches to the roster; `checkout_threshold` and `calendar`
 * arrive with their evaluators in phase 7.
 */
export const classificationSourceParameters = z.strictObject({
  enabled: templateEnabled,
  source: z
    .enum(['roster_comparison', 'checkout_threshold', 'calendar'])
    .default('roster_comparison'),
})
export type ClassificationSourceParameters = z.infer<typeof classificationSourceParameters>
