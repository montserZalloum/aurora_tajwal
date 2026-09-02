import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Queue SLAs (spec §3): a queue item unanswered for `hours` escalates to the role
 * named by `escalate_to`. The observed default is 48 hours to the department head.
 */
export const queueSlaParameters = z.strictObject({
  enabled: templateEnabled,
  hours: z.int().default(48),
  escalate_to: z.string().default('department_head'),
})
export type QueueSlaParameters = z.infer<typeof queueSlaParameters>
