import type { RuleKind } from './kinds.js'

/**
 * R2-005 (rules-engine QA run 02, P0): the business floor/ceiling on a money-shaped
 * (decimal-string) template parameter — the bound JSON Schema's `pattern` cannot
 * express (a decimal string's SIGN and MAGNITUDE), so the shared money-shape regex
 * (`templateMoney`, `./templates/common.ts`) alone let a rest-day multiplier of
 * `"-1.5000"`, `"0.0000"` or `"999999.0000"` save and persist.
 *
 * ONE table, imported by BOTH the server's save-time validator
 * (`api/src/kernel/rules/rule.service.ts`'s `assertParametersValid`) and A-10's
 * generated parameter form (`app/src/pages/admin/rule-editor/paramSchema.ts`), so the
 * inline error a person sees before saving and the 422 the server would otherwise
 * raise agree — "one spelling of the grammar, not two" (the same reasoning
 * `rule.service.ts`'s own targeting-schema reuse already states).
 *
 * Keyed by rule kind then by the parameter's DOTTED SEMANTIC PATH (array indices
 * excluded, so `income_tax.brackets[].rate` is keyed `'brackets.rate'`).
 *
 * PD-564 records the reading behind every row. Rather than widen the CONTRACT Zod
 * schema for these fields — which PD-358 would require to land as a NEW template
 * version per kind (an `ON CONFLICT (id) DO NOTHING` insert never mutates an
 * already-seeded version; see `api/db/seed/templates.ts`), a disproportionate
 * multi-kind version-bump exercise for what is a save-time business-rule gap, not a
 * shape gap — the bound lives here instead, enforced for every version (current AND
 * historical) alike, and for already-seeded databases too, with no migration.
 *
 * Sourced ranges are documented per field below; where the PRD/spec is silent on an
 * upper bound, the ceiling is a generous data-entry-error guard, not a policy limit,
 * and is called out as such.
 */
export type MoneyParameterBound = {
  /** Inclusive floor, unless `exclusiveMin` is true (then the value must exceed it). */
  min?: number
  exclusiveMin?: boolean
  /** Inclusive ceiling. */
  max?: number
  reasonEn: string
}

export const MONEY_PARAMETER_BOUNDS: Partial<Record<RuleKind, Record<string, MoneyParameterBound>>> = {
  rest_day_multiplier: {
    // spec §2.4/§4.2 examples: 1.00–1.5×. A multiplier pays extra for working the rest
    // day; ≤0 zeroes or inverts pay (R2-005's live repro). No cited multiplier in the
    // PRD/spec/corpus exceeds 3×; 10× is a generous ceiling, not a policy number.
    multiplier: { min: 0, exclusiveMin: true, max: 10, reasonEn: 'a rest-day multiplier must be a positive number, no more than 10×' },
    flat_hourly: { min: 0, max: 100000, reasonEn: 'a flat hourly rate cannot be negative' },
  },
  ph_multiplier: {
    multiplier: { min: 0, exclusiveMin: true, max: 10, reasonEn: 'a public-holiday multiplier must be a positive number, no more than 10×' },
  },
  holiday_allowance: {
    bonus_multiplier: { min: 0, exclusiveMin: true, max: 10, reasonEn: 'a holiday-allowance bonus multiplier must be a positive number, no more than 10×' },
  },
  ot_rule: {
    // spec §2.4: overtime multiplier example 1.25×.
    multiplier: { min: 0, exclusiveMin: true, max: 10, reasonEn: 'an overtime multiplier must be a positive number, no more than 10×' },
    // The two denominators divide the salary (spec §2.4/BR-3); a zero or negative
    // divisor divides by nothing or inverts pay. Ceiling is a generous guard.
    basic_denominator: { min: 0, exclusiveMin: true, max: 1000, reasonEn: 'a wage denominator must be a positive number of hours' },
    premium_denominator: { min: 0, exclusiveMin: true, max: 1000, reasonEn: 'a wage denominator must be a positive number of hours' },
    // Currency-per-hour rates; cannot be negative. Ceiling guards a data-entry error.
    basic_hourly: { min: 0, max: 100000, reasonEn: 'an hourly rate cannot be negative' },
    premium_flat_hourly: { min: 0, max: 100000, reasonEn: 'an hourly rate cannot be negative' },
    // Golden's real value is 290.0000 (spec §6.5); null means "resolve normally".
    base_override: { min: 0, max: 10000000, reasonEn: 'a wage-base override cannot be negative' },
  },
  pay_model: {
    salary: { min: 0, max: 10000000, reasonEn: 'a salary cannot be negative' },
    // §2.3: "0.0000 means unset" when `source != 'parameter'`.
    premium_denominator_hours: { min: 0, max: 1000, reasonEn: 'a wage denominator in hours cannot be negative' },
    fixed_site_rate: { min: 0, max: 100000, reasonEn: 'a currency rate cannot be negative' },
    ratio_numerator: { min: 0, max: 1000, reasonEn: 'an hours ratio numerator cannot be negative' },
    ratio_denominator: { min: 0, exclusiveMin: true, max: 1000, reasonEn: 'an hours ratio denominator must be positive' },
    amount: { min: 0, max: 10000000, reasonEn: 'a lump-sum amount cannot be negative' },
    threshold_hours: { min: 0, max: 1000, reasonEn: 'an hours threshold cannot be negative' },
  },
  eos: {
    // §2.11: service years = service days ÷ year_basis (shipped 365.25) — a zero or
    // negative basis divides by nothing. Ceiling stays near a year's length.
    year_basis: { min: 0, exclusiveMin: true, max: 400, reasonEn: 'the EOS year basis (days per year) must be a positive number near 365' },
    // §2.11/DD-6: "the share of post-enrolment service that accrues" — a share, [0,1].
    enrolled_service_share: { min: 0, max: 1, reasonEn: 'a service share must be between 0 and 1' },
  },
  allowance_proration: {
    // DD-10: "cap 100 % with a reasoned override above" — a cap of 0 zeroes every
    // allowance; the ceiling allows the reasoned-override headroom DD-10 describes.
    cap_percent: { min: 0, exclusiveMin: true, max: 1000, reasonEn: 'the allowance cap percentage must be positive' },
  },
  ss_policy: {
    // §2.9/spec: the statutory 7.5 %/14.25 % ship as fractions ("0.0750"/"0.1425"),
    // so the parameter is a share of the pot, bounded to [0, 1].
    employee_rate: { min: 0, max: 1, reasonEn: 'a contribution rate is a fraction of the pot, between 0 and 1' },
    employer_rate: { min: 0, max: 1, reasonEn: 'a contribution rate is a fraction of the pot, between 0 and 1' },
  },
  income_tax: {
    // A bracket's ceiling amount; `null` ("no ceiling") is already allowed by the
    // nullable schema and never reaches this check.
    'brackets.up_to': { min: 0, reasonEn: 'a tax-bracket ceiling cannot be negative' },
    'brackets.rate': { min: 0, max: 100, reasonEn: 'a tax-bracket rate is a percentage, between 0 and 100' },
  },
  leave_policy: {
    // §2.7's statutory sick tiers are stated in percent ("100.00"/"50.00").
    'sick_tiers.pay_percentage': { min: 0, max: 100, reasonEn: 'a sick-pay percentage must be between 0 and 100' },
  },
}

/** The bound for one (kind, dotted semantic path), or `undefined` when unbounded. */
export function moneyParameterBound(kind: RuleKind, pathKey: string): MoneyParameterBound | undefined {
  return MONEY_PARAMETER_BOUNDS[kind]?.[pathKey]
}

/**
 * Whether `raw` (a decimal string that has already passed the money-shape `pattern`)
 * violates `bound`. Returns `undefined` when it does not, so a caller can write
 * `if (moneyBoundViolation(...)) …` without a nested destructure.
 */
export function moneyBoundViolation(
  bound: MoneyParameterBound,
  raw: string,
): 'too_low' | 'too_high' | undefined {
  const numeric = Number(raw)
  if (!Number.isFinite(numeric)) return undefined // the pattern check already rejects this
  const tooLow = bound.exclusiveMin ? numeric <= (bound.min ?? 0) : bound.min !== undefined && numeric < bound.min
  if (tooLow) return 'too_low'
  if (bound.max !== undefined && numeric > bound.max) return 'too_high'
  return undefined
}

/** The Arabic phrase describing `bound`, e.g. "أكبر من 0 ولا يتجاوز 10". */
export function moneyBoundPhraseAr(bound: MoneyParameterBound): string {
  const parts: string[] = []
  if (bound.min !== undefined) parts.push(bound.exclusiveMin ? `أكبر من ${bound.min}` : `لا يقل عن ${bound.min}`)
  if (bound.max !== undefined) parts.push(`لا يتجاوز ${bound.max}`)
  return parts.join(' و')
}
