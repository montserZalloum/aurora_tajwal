import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Grace policy (requirements §9.1): 15 minutes of lateness forgiven, capped at one
 * hour per day. Both values are the observed per-site convention and stay
 * adjustable per scope.
 */
export const gracePolicyParameters = z.strictObject({
  enabled: templateEnabled,
  grace_minutes: z.int().default(15),
  daily_cap_minutes: z.int().default(60),
})
export type GracePolicyParameters = z.infer<typeof gracePolicyParameters>
