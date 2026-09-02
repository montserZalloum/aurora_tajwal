import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * What makes a day count toward rest proration (DD-3): any day with basic hours
 * qualifies. Per-site overrides are configuration, not new code.
 */
export const qualifyingDayParameters = z.strictObject({
  enabled: templateEnabled,
  rule: z.enum(['any_basic_hours']).default('any_basic_hours'),
})
export type QualifyingDayParameters = z.infer<typeof qualifyingDayParameters>
