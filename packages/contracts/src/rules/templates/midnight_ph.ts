import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * A shift crossing midnight or a public-holiday boundary (DD-17): the day splits at
 * midnight, and the contested hours land in the overtime bucket first unless the
 * per-occurrence choice says otherwise.
 */
export const midnightPhParameters = z.strictObject({
  enabled: templateEnabled,
  split: z.enum(['split_at_midnight']).default('split_at_midnight'),
  bucket_source: z.enum(['overtime_first']).default('overtime_first'),
})
export type MidnightPhParameters = z.infer<typeof midnightPhParameters>
