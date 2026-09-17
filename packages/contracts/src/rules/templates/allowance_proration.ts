import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * General-allowance proration (spec §2.8, §3; DD-14 `unconfirmed`) — v2 (PD-358).
 *
 * The allowance scales by worked days over pattern days. v1 shipped `denominator` and
 * `numerator`; phase 5 adds `rounding_dp` (DD-10's 2, applied through `truncate`, not
 * `round`) and `cap_percent` (DD-10's 100 % cap, above which a reasoned override is
 * required). `unconfirmed` stays a seed NOTE, not a parameter: DD-14 is a decision
 * about the value, and a parameter named `unconfirmed` would be a flag wearing a
 * parameter's clothes.
 *
 * v1 keys keep their name, type and default.
 */
export const allowanceProrationParameters = z.strictObject({
  enabled: templateEnabled,
  denominator: z.enum(['pattern_days']).default('pattern_days'),
  numerator: z.enum(['worked_days']).default('worked_days'),
  /** §2.8: the allowance line's quantity ratio is truncated at this many places, never rounded. */
  rounding_dp: z.int().default(2),
  /** DD-10: cap the allowance at this percentage; above it needs a reasoned override. */
  cap_percent: templateMoney.default('100.0000'),
})
export type AllowanceProrationParameters = z.infer<typeof allowanceProrationParameters>
