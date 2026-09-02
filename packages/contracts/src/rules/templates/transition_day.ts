import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * The day a worker flips between sites or patterns (third meeting س6, PD-9): the
 * day is split at the handover point and the cut-over is shown before confirm.
 */
export const transitionDayParameters = z.strictObject({
  enabled: templateEnabled,
  strategy: z.enum(['split_at_handover']).default('split_at_handover'),
})
export type TransitionDayParameters = z.infer<typeof transitionDayParameters>
