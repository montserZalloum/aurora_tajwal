import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * SS wage allocation across concurrent contracts (spec §2.4): a person with more
 * than one contract contributes through exactly one of them; `strategy` says which.
 * The completeness check errors when the resolution is not unique.
 */
export const ssAllocationParameters = z.strictObject({
  enabled: templateEnabled,
  strategy: z.enum(['highest_wage']).default('highest_wage'),
})
export type SsAllocationParameters = z.infer<typeof ssAllocationParameters>
