import { z } from 'zod'
import type { ZodTypeAny } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * The six pay models (PRD §4.3, phase-5 spec §2.3 and §3). Phase 0 registered ONE
 * template under `kind = 'pay_model'` — `monthly` — because it was the only one with
 * an evaluator; phase 5 adds the other five as NEW CODES under the same kind.
 *
 * `monthly` is UNCHANGED and stays at v1 (PD-359). Its `salary` parameter is the
 * dry-run cohort's representative salary: phase 0 had no contracts, so the dry run
 * needed a number to price a cohort. A real payroll run reads
 * `employment_contract.pay_rate` (`pay_rate_kind = monthly`) and IGNORES this
 * parameter — the parameter exists only so a template can be dry-run before any
 * contract exists.
 *
 * Each of the five new codes is a v1 template of its own (`rule_template`'s unique
 * key is `(kind, code, template_version)`): `shifts`, `daily_wage`, `lump_sum`,
 * `all_or_prorate`, `flat_cycle`. Their evaluators land in T06; until then the seed
 * registers them with `implementation_key = NotImplementedTemplate` and the dry
 * runner skips them (§3).
 */

/** The closed set of phases-5 pay-model codes. `monthly` first — it is the v1 one. */
export const PAY_MODEL_CODES = [
  'monthly',
  'shifts',
  'daily_wage',
  'lump_sum',
  'all_or_prorate',
  'flat_cycle',
] as const
export type PayModelCode = (typeof PAY_MODEL_CODES)[number]

/** The `daily_wage.day_divisor` set (spec §2.3: ∈ {8, 12, 16}). */
export const DAILY_WAGE_DAY_DIVISORS = [8, 12, 16] as const

/**
 * `pay_model.monthly` (PRD §4.3, spec §2.3) — the one template with a real evaluator
 * in phase 0. `salary ÷ (denominator_hours_per_day × calendar_days) × (basic + rest +
 * holiday)`, truncated to 4 dp, net to 2 dp (INV-6).
 *
 * PD-359: the `salary` parameter is the dry-run cohort's representative salary; a
 * payroll run over a contract reads `employment_contract.pay_rate` and never this.
 */
export const payModelMonthlyParameters = z.strictObject({
  enabled: templateEnabled,
  salary: templateMoney.default('600.0000'),
  denominator_hours_per_day: z.int().default(8),
})
export type PayModelMonthlyParameters = z.infer<typeof payModelMonthlyParameters>

/**
 * `pay_model.shifts` (spec §2.3, §3): `basic × (salary ÷ المطلوب)`; premiums on the
 * premium denominator. BR-3: `premium_denominator_source` defaults to `basic` — the
 * basic denominator, i.e. المطلوب — because an overtime hour that costs less than a
 * basic hour is almost always a misconfiguration. `premium_denominator_hours` is read
 * only when `source = 'parameter'`; `0.0000` means «unset».
 */
export const payModelShiftsParameters = z.strictObject({
  enabled: templateEnabled,
  premium_denominator_source: z.enum(['basic', 'parameter']).default('basic'),
  premium_denominator_hours: templateMoney.default('0.0000'),
})
export type PayModelShiftsParameters = z.infer<typeof payModelShiftsParameters>

/**
 * `pay_model.daily_wage` (spec §2.3, §3): `(basic ÷ day_divisor) × rate` + OT per rule.
 * `rate_source` is the resolution switch: `fixed_site_rate` and `ratio` read their
 * parameters; `personal_hourly`, `salary_div_days`, `rate_div_12` and
 * `personal_flat_day` read `employment_contract.pay_rate` (with `days_param` for
 * `salary_div_days`). `ot_rule_ref` names an `ot_rule` rule id or NULL = resolve
 * normally.
 */
export const payModelDailyWageParameters = z.strictObject({
  enabled: templateEnabled,
  day_divisor: z
    .int()
    .default(8)
    .refine((value) => (DAILY_WAGE_DAY_DIVISORS as readonly number[]).includes(value), {
      message: 'day_divisor must be one of 8, 12 or 16 (spec §2.3)',
    }),
  rate_source: z
    .enum([
      'fixed_site_rate',
      'ratio',
      'personal_hourly',
      'salary_div_days',
      'rate_div_12',
      'personal_flat_day',
    ])
    .default('personal_flat_day'),
  fixed_site_rate: templateMoney.default('0.0000'),
  ratio_numerator: templateMoney.default('1.0000'),
  ratio_denominator: templateMoney.default('1.0000'),
  days_param: z.int().default(27),
  ot_rule_ref: z.string().nullable().default(null),
})
export type PayModelDailyWageParameters = z.infer<typeof payModelDailyWageParameters>

/**
 * `pay_model.lump_sum` (مقطوع, FR-EMP-4, spec §3): a fixed amount while service
 * stands; punches are documentation only. `year_end_bonus_discretionary` encodes
 * that the year-end bonus is a reasoned grant, not a formula.
 */
export const payModelLumpSumParameters = z.strictObject({
  enabled: templateEnabled,
  amount: templateMoney.default('0.0000'),
  year_end_bonus_discretionary: z.boolean().default(true),
})
export type PayModelLumpSumParameters = z.infer<typeof payModelLumpSumParameters>

/**
 * `pay_model.all_or_prorate` (spec §2.3, §3; PD-432): full salary if `hours ≥ threshold`,
 * else `(basic + friday) × salary ÷ المطلوب`.
 *
 * `threshold_source` selects WHERE the threshold is read:
 *   · `stored` (default, the shipped behaviour) — the ONE stored required-hours number
 *     `threshold_hours`; spec §3.2.3's dry run validates it against المطلوب (T06's check,
 *     not this schema's).
 *   · `pattern` — the threshold IS the contract's pattern المطلوب for the period
 *     (`requiredSeconds`), and `threshold_hours` is IGNORED. Tadamon's file rule is
 *     `AV = IF(AK ≥ AL, salary, (AM+AQ) × salary ÷ AL)` with AL = the pattern's OWN hours
 *     (T 260 / TT 310 / A 300 / BB 210); one stored number cannot be four patterns'
 *     threshold, and §3.2.3's divergence warning exists because the intent is
 *     threshold = المطلوب.
 */
export const payModelAllOrProrateParameters = z.strictObject({
  enabled: templateEnabled,
  threshold_hours: templateMoney.default('0.0000'),
  threshold_source: z.enum(['stored', 'pattern']).default('stored'),
})
export type PayModelAllOrProrateParameters = z.infer<typeof payModelAllOrProrateParameters>

/**
 * `pay_model.flat_cycle` (spec §2.3, §3; BR-20): `hours × rate ÷ standard_day` — no
 * premiums, but classification still ran. `daily_rate_source` is
 * `participation_personal_rate`: the rate comes from
 * `pay_cycle_participation.personal_daily_rate` (the shutdown's J3 memo), not from a
 * contract rate.
 */
export const payModelFlatCycleParameters = z.strictObject({
  enabled: templateEnabled,
  standard_day_hours: z.int().default(12),
  daily_rate_source: z.enum(['participation_personal_rate']).default('participation_personal_rate'),
})
export type PayModelFlatCycleParameters = z.infer<typeof payModelFlatCycleParameters>

/** One schema per code — what the seed registers and the editor keys its form off. */
export const PAY_MODEL_TEMPLATE_SCHEMAS: Record<PayModelCode, ZodTypeAny> = {
  monthly: payModelMonthlyParameters,
  shifts: payModelShiftsParameters,
  daily_wage: payModelDailyWageParameters,
  lump_sum: payModelLumpSumParameters,
  all_or_prorate: payModelAllOrProrateParameters,
  flat_cycle: payModelFlatCycleParameters,
}

/**
 * The schema for a pay-model code. Throws for a code that is not in the closed set
 * rather than returning `undefined` — a caller that reached here with a bad code has
 * a bug, and a silent fallback would register the wrong parameter surface.
 */
export function payModelParametersFor(code: PayModelCode): ZodTypeAny {
  return PAY_MODEL_TEMPLATE_SCHEMAS[code]
}

/**
 * The `kind = 'pay_model'` parameter schema `TEMPLATE_PARAMETER_SCHEMAS` keys (the
 * monthly model), kept as the kind's own entry so a kind-iterating caller that does
 * not know about codes still gets a usable schema.
 */
export const payModelParameters = payModelMonthlyParameters
export type PayModelParameters = PayModelMonthlyParameters
