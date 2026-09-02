import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/** Rest-day multiplier applied to hours worked on the weekly rest day (PRD §4.3). */
export const restDayMultiplierParameters = z.strictObject({
  enabled: templateEnabled,
  multiplier: templateMoney.default('1.5000'),
})
export type RestDayMultiplierParameters = z.infer<typeof restDayMultiplierParameters>
