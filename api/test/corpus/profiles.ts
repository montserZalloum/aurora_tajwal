import {
  PAY_MODEL_CODES,
  TEMPLATE_PARAMETER_SCHEMAS,
  templateSchemaFor,
  type PayModelCode,
  type RuleKind,
} from '@tajwal/contracts'

/**
 * `api/test/corpus/profiles.ts` — spec §6.4/§6.5's site profile, as the ENGINE's rule
 * parameters (PD-401 item 2).
 *
 * The fixture's `profile.templates` are DESCRIPTIVE: they carry the analysis's own
 * vocabulary (`divisor_hours`, `premium_denominator`, `ph_days`, `manual_slot_values`,
 * `code: 'attendance_days_threshold'`), which the engine neither knows nor validates.
 * This table is the hand-written translation of each unit's §6.5 row into the engine's
 * template CODES and parameter SCHEMAS.
 *
 * ONE ENTRY PER UNIT, keyed by the registry slug. Each kind maps to that kind's
 * parameters. `pay_model` carries the engine code under the reserved `code` key beside
 * its parameters, because `pay_model` is the one kind with six templates; the schema
 * that validates the rest is chosen from that code.
 *
 * VALIDATED AT LOAD, NEVER SILENTLY DEFAULTED. `CORPUS_PROFILES` is the result of
 * `parseCorpusProfiles()`: every kind's parameters are parsed through the contracts'
 * zod schema (strict — an unknown key is a failure). `configureProfile` then hands the
 * parsed values to `seedPayrollRuleLayer({parameters})`. A parameter the schema refuses
 * is a typecheck/test failure here, not a run that quietly prices something else.
 *
 * WHAT IS NOT CONFIGURED. The engine's system set already carries PD-384's four
 * `pay_model` rules — the generic `monthly` floor at priority 0 and three
 * attendance-type-keyed rules (شفتات ⇒ `shifts`, يوميات ⇒ `daily_wage`, مقطوع ⇒
 * `lump_sum`) with the codes' schema defaults. Only the `monthly` floor is reachable
 * through `seedPayrollRuleLayer`'s `parameters` (a per-cohort rule is a carried
 * rule); so a non-monthly `pay_model` entry here records the unit's observed model but
 * its parameters are NOT merged into the floor (which would fail the floor's own
 * schema). `all_or_prorate` (07/tadamon) and `flat_cycle` (05/shutdown) have no system
 * rule at all: they are site/cycle rules a later lane adds through the p0 fixtures
 * (PD-401 item 2), and their absence is part of why the units are expected red.
 */

export type UnitRef =
  | '05/maint'
  | '05/gas'
  | '05/golden'
  | '05/cementra-main'
  | '05/cementra-other'
  | '05/shutdown'
  | '07/cementra'
  | '07/jpmc-shadeeh'
  | '07/phosphate'
  | '07/tadamon'
  | '07/amco-housekeeping'
  | '07/transaction-fingerprint'

export type CorpusProfileParams = Partial<Record<RuleKind, Record<string, unknown>>>

const RAW_PROFILES: Record<UnitRef, CorpusProfileParams> = {
  /* ────────────────────────────────────────────────────────────── May 2026 */

  // §6.5: daily_wage personal_hourly, OT same_rate; no rest (daily); ÷3 identity ⇒
  // full day; manual SS list 290 × 7.5 % once/person.
  '05/cementra-other': {
    pay_model: { code: 'daily_wage', day_divisor: 8, rate_source: 'personal_hourly' },
    ot_rule: { variant: 'same_rate' },
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
    allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days', rounding_dp: 2 },
    ss_policy: {
      mode: 'distinct_days_only',
      day_threshold: 16,
      threshold_operator: 'gte',
      employee_rate: '0.0750',
      employer_rate: '0.1425',
      pot_source: 'registered_wage',
    },
  },

  // §6.5: monthly; daily_wage ratio 18/16, OT same_rate; weekly, min_qualifying_days 3;
  // holiday roster_hours_of_day, denial_cutoff 3; allowance roster_hours_of_day; SS ≥16.
  '05/cementra-main': {
    pay_model: { code: 'monthly', denominator_hours_per_day: 8 },
    rest_proration: { weighting: 'weekly', min_qualifying_days: 3 },
    holiday_allowance: { source: 'roster_hours_of_day', denial_cutoff: 3, requires_continuity: true },
    allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days', rounding_dp: 2 },
    ss_policy: {
      mode: 'by_employment_type',
      day_threshold: 16,
      threshold_operator: 'gte',
      pot_source: 'registered_wage',
    },
  },

  // §6.5: shifts (premium_denominator = basic, row 10); daily_wage fixed_site_rate
  // 14/8, OT flat_per_hour 1.00; no rest/holiday; SS >8 on full salary.
  '05/gas': {
    pay_model: { code: 'shifts', premium_denominator_source: 'basic' },
    ot_rule: {
      variant: 'flat_per_hour',
      basic_denominator: '1.0000',
      premium_denominator: '1.0000',
      premium_flat_hourly: '1.0000',
    },
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
    ss_policy: {
      mode: 'by_employment_type',
      day_threshold: 8,
      threshold_operator: 'gt',
      pot_source: 'full_salary',
    },
  },

  // §6.5: monthly; shifts (256/240); daily_wage salary_div_days 27/12, OT on 290;
  // weekly rest; holiday allowance 48 h via roster_hours_of_day; SS per row.
  '05/golden': {
    pay_model: { code: 'monthly', denominator_hours_per_day: 8 },
    rest_proration: { weighting: 'weekly' },
    holiday_allowance: { source: 'roster_hours_of_day' },
    ot_rule: { variant: 'multiplier', multiplier: '1.2500', base_override: '290.0000' },
    ss_policy: { day_threshold: 16, threshold_operator: 'gte', pot_source: 'registered_wage' },
  },

  // §6.5: monthly; monthly proration (slots = rest days); PH 25–30; SS >15 full salary.
  '05/maint': {
    pay_model: { code: 'monthly', denominator_hours_per_day: 8 },
    rest_proration: { weighting: 'monthly' },
    holiday_allowance: { source: 'roster_hours_of_day' },
    allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days' },
    ss_policy: {
      mode: 'distinct_days_only',
      day_threshold: 15,
      threshold_operator: 'gt',
      pot_source: 'full_salary',
    },
  },

  // §6.5: flat_cycle 12 h, personal rates; no rest; no leave; SS none observed (row 7).
  '05/shutdown': {
    pay_model: { code: 'flat_cycle', standard_day_hours: 12 },
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
    allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days' },
    ss_policy: { enabled: false },
  },

  /* ───────────────────────────────────────────────────────────── July 2026 */

  // §6.5: daily_wage personal_hourly; no rest; ÷3; manual 21.75 once/person.
  '07/cementra': {
    pay_model: { code: 'daily_wage', day_divisor: 8, rate_source: 'personal_hourly' },
    ot_rule: { variant: 'same_rate' },
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
    ss_policy: {
      mode: 'distinct_days_only',
      day_threshold: 16,
      threshold_operator: 'gte',
      employee_rate: '0.0750',
      employer_rate: '0.1425',
    },
  },

  // §6.5: monthly OT multiplier 1.25 (row 1); daily_wage fixed_site_rate 14/8, OT
  // flat_per_hour 1.00; manual slots as overrides; ÷3; SS >16.
  '07/jpmc-shadeeh': {
    pay_model: { code: 'monthly', denominator_hours_per_day: 8 },
    ot_rule: { variant: 'multiplier', multiplier: '1.2500' },
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
    ss_policy: { day_threshold: 16, threshold_operator: 'gt', pot_source: 'full_salary' },
  },

  // §6.5: shifts 168–204; daily ≡ shifts; one monthly; leave full rate ÷240 (row 6);
  // SS ≥8 on full salary.
  '07/phosphate': {
    pay_model: { code: 'monthly', denominator_hours_per_day: 8 },
    rest_proration: { weighting: 'weekly' },
    holiday_allowance: { source: 'roster_hours_of_day' },
    ss_policy: { day_threshold: 8, threshold_operator: 'gte', pot_source: 'full_salary' },
  },

  // §6.5: all_or_prorate T 260 / TT 310; no rest; sick 50 % tier 1; annual dropped
  // (row 5); SS ≥14 / ≥8 manual pot.
  '07/tadamon': {
    pay_model: { code: 'all_or_prorate', threshold_hours: '260.0000' },
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
    ss_policy: { day_threshold: 14, threshold_operator: 'gte', pot_source: 'registered_wage' },
  },

  // §6.5: hours-only sheet whose payroll lines are empty by construction — phase 7's
  // money witness; the profile configures nothing the run can price.
  '07/amco-housekeeping': {
    rest_proration: { weighting: 'none' },
    holiday_allowance: { source: 'none' },
  },

  // §6.5: input-truth labels only; no rule-dressed money.
  '07/transaction-fingerprint': {},
}

/** The code a `pay_model` entry names, or `null` when the unit has no pay-model entry. */
function payModelCodeOf(entry: CorpusProfileParams): PayModelCode | null {
  const params = entry.pay_model
  if (!params) return null
  const code = params['code']
  if (typeof code !== 'string' || !(PAY_MODEL_CODES as readonly string[]).includes(code)) {
    throw new Error(
      `corpus/profiles: pay_model.code must be one of ${PAY_MODEL_CODES.join(', ')}, got ${JSON.stringify(code)}`,
    )
  }
  return code as PayModelCode
}

/**
 * Parse one kind's parameters through its template schema. `pay_model` picks the
 * schema named by the entry's `code`; the `code` key itself is not a parameter and is
 * stripped. Throws (naming the unit and kind) on any schema refusal — a strict object
 * rejects an unknown key, so a descriptive parameter leaking in is caught here.
 */
function parseKind(unit: UnitRef, kind: RuleKind, params: Record<string, unknown>): Record<string, unknown> {
  try {
    if (kind === 'pay_model') {
      const code = payModelCodeOf({ pay_model: params })!
      const { code: _code, ...rest } = params
      return templateSchemaFor('pay_model', code)!.parse(rest) as Record<string, unknown>
    }
    return TEMPLATE_PARAMETER_SCHEMAS[kind].parse(params) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      `corpus/profiles: ${unit} ${kind} parameters refused by the template schema — ${String(error)}`,
      { cause: error },
    )
  }
}

function parseCorpusProfiles(): Record<UnitRef, CorpusProfileParams> {
  const parsed = {} as Record<UnitRef, CorpusProfileParams>
  for (const [unit, entry] of Object.entries(RAW_PROFILES) as Array<[UnitRef, CorpusProfileParams]>) {
    const kinds = {} as CorpusProfileParams
    for (const [kind, params] of Object.entries(entry) as Array<[RuleKind, Record<string, unknown>]>) {
      kinds[kind] = parseKind(unit, kind, params)
    }
    // Keep the pay_model code discoverable for `configureProfile`; the code is not a
    // parameter, so it is re-attached only here (never merged into a rule).
    if (entry.pay_model) kinds.pay_model = { code: payModelCodeOf(entry), ...kinds.pay_model }
    parsed[unit] = kinds
  }
  return parsed
}

/** Every unit's engine parameters, already parsed against the template schemas. */
export const CORPUS_PROFILES: Record<UnitRef, CorpusProfileParams> = parseCorpusProfiles()

/** The profiles by registry slug, or `undefined` for `_smoke` (the hand-written control runs on the seed defaults). */
export function corpusProfileFor(ref: string): CorpusProfileParams | undefined {
  return (CORPUS_PROFILES as Record<string, CorpusProfileParams>)[ref]
}

/** The engine `pay_model` code a unit names, or `null` when it names none. */
export function corpusPayModelCode(ref: string): PayModelCode | null {
  const entry = corpusProfileFor(ref)
  if (!entry) return null
  return payModelCodeOf(entry)
}
