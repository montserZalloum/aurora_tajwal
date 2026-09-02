import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Holiday allowance (spec §3): a bonus on the rostered hours of a public-holiday
 * worked. `source` names where the day's hours come from; `roster_hours_of_day` is
 * the phase-0 default.
 */
export const holidayAllowanceParameters = z.strictObject({
  enabled: templateEnabled,
  bonus_multiplier: templateMoney.default('1.0000'),
  source: z.enum(['roster_hours_of_day']).default('roster_hours_of_day'),
})
export type HolidayAllowanceParameters = z.infer<typeof holidayAllowanceParameters>
