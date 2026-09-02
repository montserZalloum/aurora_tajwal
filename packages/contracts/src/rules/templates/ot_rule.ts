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
  // The two default to the SAME value — the shape of a flat contract — because a
  // denominator divides the salary, so a SMALLER one pays MORE per hour. Defaulting
  // premium above basic would ship a template whose own defaults trip BR-3, making
  // a rule set on pure defaults impossible to activate: the first thing anyone did
  // with the engine would be to hit an error the engine itself created. The real
  // per-site values are configuration, and the completeness check is what insists
  // somebody sets them.
  basic_denominator: templateMoney.default('1.0000'),
  premium_denominator: templateMoney.default('1.0000'),
  basic_hourly: templateMoney.default('1.0000'),
  premium_flat_hourly: templateMoney.default('1.7500'),
  ot_base_includes_allowances: z.boolean().default(false),
})
export type OtRuleParameters = z.infer<typeof otRuleParameters>
