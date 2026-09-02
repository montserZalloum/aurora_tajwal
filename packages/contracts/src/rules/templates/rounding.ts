import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Time rounding (DD-16): punch times are rounded to the nearest quarter hour,
 * applied per day. The shipped defaults are the observed convention; both are
 * parameters because the convention was never confirmed in writing.
 */
export const roundingParameters = z.strictObject({
  enabled: templateEnabled,
  granularity: z.enum(['nearest_quarter']).default('nearest_quarter'),
  applied_at: z.enum(['per_day']).default('per_day'),
})
export type RoundingParameters = z.infer<typeof roundingParameters>
