import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Who is exempt from fingerprint attendance (spec §2.3, §3) — v2 (PD-358).
 *
 * `standard` is the phase-0 policy: an exempt employee's day comes from the roster
 * rather than the device. Phase 5 adds `fixed_salary_no_premiums`: the short-circuit
 * of §2.3 under which basic = salary, no OT, no rest entitlement, allowances allowed
 * and hours are documentary.
 */
export const fingerprintExemptPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  policy: z.enum(['standard', 'fixed_salary_no_premiums']).default('standard'),
})
export type FingerprintExemptPolicyParameters = z.infer<typeof fingerprintExemptPolicyParameters>
