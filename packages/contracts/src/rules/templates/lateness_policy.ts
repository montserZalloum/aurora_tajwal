import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Lateness policy (attendance-policy review, 24 Sep 2026) — how a late arrival on a rostered
 * work day is COUNTED. It measures; it never moves money. A late arrival already costs paid
 * hours through the device span (station D pays in→out), so any future lateness deduction is
 * a separate, opt-in consequence rule that must be designed against double charging — never
 * a parameter here.
 *
 * THE GRACE IS NOT A PARAMETER OF THIS KIND. It stays `grace_policy.lateness_grace_minutes`,
 * the one number station D already reads to write its `grace` adjustment (phase-3 spec §2.8).
 * Two numbers for one tolerance is how the flag and the count come to disagree about the
 * same arrival; and a template key may never be dropped from a kind (PD-358: a v1 rule's
 * stored parameters must parse under every later version), so the grace could not move out
 * of `grace_policy` without leaving a dead copy behind. «No grace period» is that rule at 0.
 *
 * `count_mode`, once an arrival is past the grace:
 *   - `from_shift_start` — every minute after the shift start counts (07:23 on a 07:00 shift
 *     with a 15-minute grace = 23 minutes). The seeded default: a grace is a tolerance,
 *     not a discount.
 *   - `beyond_grace` — only the minutes past the grace count (the same arrival = 8 minutes).
 * Within the grace the day counts zero under both modes.
 */
export const LATENESS_COUNT_MODES = ['from_shift_start', 'beyond_grace'] as const
export type LatenessCountMode = (typeof LATENESS_COUNT_MODES)[number]

export const latenessPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  count_mode: z.enum(LATENESS_COUNT_MODES).default('from_shift_start'),
})
export type LatenessPolicyParameters = z.infer<typeof latenessPolicyParameters>
