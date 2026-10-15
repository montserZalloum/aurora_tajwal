import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/** Rest-day multiplier applied to hours worked on the weekly rest day (PRD §4.3). */
export const restDayMultiplierParameters = z.strictObject({
  enabled: templateEnabled,
  // v2 makes the pricing mode explicit. Missing values on historical rules parse as
  // multiplier, keeping every existing rule version on its original calculation.
  variant: z.enum(['multiplier', 'flat_per_hour']).default('multiplier'),
  multiplier: templateMoney.default('1.5000'),
  flat_hourly: templateMoney.default('1.0000'),
})
export type RestDayMultiplierParameters = z.infer<typeof restDayMultiplierParameters>
