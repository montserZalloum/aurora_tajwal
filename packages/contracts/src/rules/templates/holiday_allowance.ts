import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Holiday allowance (spec §2.6, §3) — v2 (PD-358).
 *
 * A bonus on the hours of a public-holiday block. v1 shipped `source`
 * (`roster_hours_of_day`) and `bonus_multiplier`; phase 5 widens the source enum to
 * the §2.6 set and adds the three parameters §3 gives:
 *
 *  - `fixed_hours_per_day` is read only when `source = 'fixed_hours_per_day'`
 *    (retained for a site with a contract that says so).
 *  - `denial_cutoff` is BR-22's minimum attended days in the window — default 0,
 *    Cementra 3.
 *  - `requires_continuity` (§2.6): attendance before the PH block and at least one
 *    day after it, or the allowance is forfeited entirely.
 *
 * v1 keys keep their name, type and default; `weekly`'s `roster_hours_of_day` remains
 * the default.
 */
export const holidayAllowanceParameters = z.strictObject({
  enabled: templateEnabled,
  bonus_multiplier: templateMoney.default('1.0000'),
  source: z
    .enum(['roster_hours_of_day', 'fixed_hours_per_day', 'none'])
    .default('roster_hours_of_day'),
  /** Read only when `source = 'fixed_hours_per_day'` (§2.6). */
  fixed_hours_per_day: z.int().default(8),
  /** BR-22: attended days in the window below this deny the allowance; default 0, Cementra 3. */
  denial_cutoff: z.int().default(0),
  /** §2.6: no attendance before the block and at least one day after ⇒ allowance 0. */
  requires_continuity: z.boolean().default(true),
})
export type HolidayAllowanceParameters = z.infer<typeof holidayAllowanceParameters>
