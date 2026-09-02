import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/** Public-holiday multiplier applied to the holiday bucket of hours (PRD §4.3). */
export const phMultiplierParameters = z.strictObject({
  enabled: templateEnabled,
  multiplier: templateMoney.default('1.5000'),
})
export type PhMultiplierParameters = z.infer<typeof phMultiplierParameters>
