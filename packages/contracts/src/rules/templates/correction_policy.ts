import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * How a wrong invoice is corrected (DD-18, spec §2.7): `next_period_adjustment`
 * lands the correction as an adjustment on the next period's invoice rather than
 * rewriting a sent one, `credit_note` posts it against the issued invoice, and
 * `client_choice` leaves the commercial owner to choose on B-6. The default is
 * `next_period_adjustment`.
 */
export const correctionPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  policy: z
    .enum(['next_period_adjustment', 'credit_note', 'client_choice'])
    .default('next_period_adjustment'),
})
export type CorrectionPolicyParameters = z.infer<typeof correctionPolicyParameters>
