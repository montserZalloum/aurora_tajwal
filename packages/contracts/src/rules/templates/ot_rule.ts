import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Overtime rates (PRD §4.3, spec §2.4, §3) — v2 (PD-358).
 *
 * The two denominators are the pair INV-16 / BR-3 compares: `premium_denominator`
 * must not exceed `basic_denominator` — an overtime hour that costs less than a basic
 * hour is almost always a misconfiguration, and the completeness check has to be able
 * to see both sides to say so. `ot_base_includes_allowances` is DD-4's parameter
 * (shipped false, unconfirmed).
 *
 * Phase 5 adds §2.4's variant switch: `multiplier` (the default, with `multiplier`),
 * `flat_per_hour`, `same_rate`, `manual_amount` (a reasoned override, never a free
 * number) and `none`. `base_override` prices OT on a base other than the salary —
 * Golden's OT is priced on 290 rather than the contract salary — and NULL means
 * «resolve normally».
 *
 * The FIVE v1 fields are kept verbatim (name, type, default), so a v1 rule's stored
 * parameters parse unchanged; the classification module's `otRuleParameters.parse`
 * reads the winner's merged parameters through this same schema.
 *
 * The two denominators default to the SAME value — the shape of a flat contract —
 * because a denominator divides the salary, so a SMALLER one pays MORE per hour.
 * Defaulting premium above basic would ship a template whose own defaults trip BR-3,
 * making a rule set on pure defaults impossible to activate.
 */
export const otRuleParameters = z.strictObject({
  enabled: templateEnabled,
  basic_denominator: templateMoney.default('1.0000'),
  premium_denominator: templateMoney.default('1.0000'),
  basic_hourly: templateMoney.default('1.0000'),
  premium_flat_hourly: templateMoney.default('1.7500'),
  ot_base_includes_allowances: z.boolean().default(false),
  /** §2.4: how the overtime line is priced. */
  variant: z
    .enum(['multiplier', 'flat_per_hour', 'same_rate', 'manual_amount', 'none'])
    .default('multiplier'),
  /** §2.4: the multiplier applied when `variant = 'multiplier'`. */
  multiplier: templateMoney.default('1.2500'),
  /** Golden: OT priced on 290 rather than the salary; NULL = resolve normally. */
  base_override: templateMoney.nullable().default(null),
})
export type OtRuleParameters = z.infer<typeof otRuleParameters>
