import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * `pay_model.monthly` (PRD §4.3, spec §2.6) — the one template with a real evaluator
 * in phase 0. `salary ÷ (denominator_hours_per_day × calendar_days) × (basic + rest +
 * holiday)`, truncated to 4 dp, net to 2 dp (INV-6). The other five pay-model
 * variants land with their evaluators in phase 5.
 */
export const payModelParameters = z.strictObject({
  enabled: templateEnabled,
  salary: templateMoney.default('600.0000'),
  denominator_hours_per_day: z.int().default(8),
})
export type PayModelParameters = z.infer<typeof payModelParameters>
