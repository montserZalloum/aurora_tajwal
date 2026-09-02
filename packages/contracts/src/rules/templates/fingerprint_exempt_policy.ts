import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Who is exempt from fingerprint attendance (spec §3): the standard policy, under
 * which an exempt employee's day comes from the roster rather than the device.
 */
export const fingerprintExemptPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  policy: z.enum(['standard']).default('standard'),
})
export type FingerprintExemptPolicyParameters = z.infer<typeof fingerprintExemptPolicyParameters>
