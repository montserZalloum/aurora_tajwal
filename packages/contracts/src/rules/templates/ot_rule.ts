import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Overtime rates (PRD §4.3). The two denominators are the pair INV-16 / BR-3
 * compares: `premium_denominator` must not exceed `basic_denominator` — an overtime
 * hour that costs less than a basic hour is almost always a misconfiguration, and
 * the completeness check has to be able to see both sides to say so.
 * `ot_base_includes_allowances` is DD-4's parameter (shipped false, unconfirmed).
 */
export const otRuleParameters = z.strictObject({
  enabled: templateEnabled,
  basic_denominator: templateMoney.default('1.0000'),
  premium_denominator: templateMoney.default('1.7500'),
  basic_hourly: templateMoney.default('1.0000'),
  premium_flat_hourly: templateMoney.default('1.7500'),
  ot_base_includes_allowances: z.boolean().default(false),
})
export type OtRuleParameters = z.infer<typeof otRuleParameters>
