import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Social-security enrolment policy (DD-7, inference R6): daily, hourly and piece
 * workers enrol once they reach `min_distinct_days` distinct working days in the
 * month; monthly employees always enrol. Statutory, not a preference.
 */
export const ssPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  min_distinct_days: z.int().default(16),
})
export type SsPolicyParameters = z.infer<typeof ssPolicyParameters>
