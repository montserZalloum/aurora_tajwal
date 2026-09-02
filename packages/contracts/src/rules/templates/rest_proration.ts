import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Rest-day proration (spec §3): the weighted ratio of worked to available days that
 * turns the roster gap into a rest entitlement. Cementra-family sites carry
 * `min_qualifying_days = 3`; the statutory default is 0 (DD-3 adjacency).
 */
export const restProrationParameters = z.strictObject({
  enabled: templateEnabled,
  min_qualifying_days: z.int().default(0),
  weighting: z.enum(['weekly']).default('weekly'),
})
export type RestProrationParameters = z.infer<typeof restProrationParameters>
