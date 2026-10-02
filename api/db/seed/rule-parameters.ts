import {
  TEMPLATE_PARAMETER_SCHEMAS,
  fingerprintExemptPolicySeedParameters,
  type RuleKind,
  type Targeting,
} from '@tajwal/contracts'

/**
 * Per-kind rule parameters for the system rule set v1 and the four site profiles
 * (spec §6 items 9–10; DECISIONS.md).
 *
 * The baseline for every kind is the template's own Zod default — `schema.parse({})`
 * — spelled out as a literal object rather than left as an empty `{}` on the rule
 * row, for two reasons: `profiles-complete.spec.ts`'s "carries a value for every
 * parameter of every template it uses" test reads the rule's OWN `parameters`
 * column, and its "ships its default in every profile, tagged unconfirmed rather
 * than left out" test requires `income_tax` / `eos` / `allowance_proration` to be
 * non-empty objects — `{}` (relying purely on the merge at resolve time) would
 * read as "left out" and fail that assertion.
 *
 * `FLAVOR_OVERRIDE` is deliberately small. Only `pay_model` has a real evaluator in
 * P0 (`P0_IMPLEMENTED_TEMPLATE`), and every other kind's numbers are inert
 * configuration data with no P0 evaluator reading them (`KIND_IMPLEMENTED_IN`) — so
 * the four profiles carry the SAME safe values for twenty-two of the twenty-four
 * kinds, differentiated only where `requirements.md` §9.1 gives a clean signal
 * (`rest_day_multiplier` / `ph_multiplier`) and `site_profile.description` names the
 * real per-site formula in words for the phase that implements it. `pay_model`
 * itself stays uniform: P0 registers only the `monthly` template (the other five
 * pay-model variants land in phase 5, `kinds.ts`), so a profile whose real formula
 * is "shifts" or "daily wage" cannot yet carry those parameters — there is no
 * template for them to validate against.
 */

export type ProfileFlavor = 'system' | 'PHOSPHATE' | 'MAINT' | 'GOLDEN' | 'SHUTDOWN' | 'CHECKOUT'

/**
 * Every kind whose DECISIONS.md row is `open` / `not evidenced` / "not in the
 * corpus" — as opposed to `Closed`, `Recorded`, or resolved `inference` — gets its
 * rule tagged. The gate only asserts the three DECISIONS.md calls out by name
 * (DD-5, DD-6, DD-14); the rest are tagged because the brief's own instruction is
 * broader: "DD-5 … DD-6 … DD-14 … and the others DECISIONS.md marks open" ship with
 * the default and are tagged `unconfirmed`. DD-9/10/11/12/13 have no rule kind in
 * P0's 24 to attach to (mid-cycle rate convention, cash rounding / allowance cap /
 * calendar ownership / invoice numbering, portal language, migration depth,
 * retention) and are named in the seed's own report rather than silently skipped.
 */
const DD_NOTE: Partial<Record<RuleKind, string>> = {
  pay_model:
    'phase 5 (PD-359): the five new pay-model codes (shifts, daily_wage, lump_sum, ' +
    'all_or_prorate, flat_cycle) are registered as templates with NotImplementedTemplate ' +
    'until T06 lands their evaluators, so every profile still authors the monthly rule. ' +
    'T06 re-points PHOSPHATE to shifts, MAINT and GOLDEN to daily_wage and SHUTDOWN to ' +
    'flat_cycle when the evaluators exist; the profile descriptions already record the ' +
    'real per-site formula.',
  qualifying_day:
    'unconfirmed — DD-3: qualifying-day value per site is open (BA + payroll accountant to ' +
    'confirm); shipped default rule=any_basic_hours.',
  ot_rule:
    'unconfirmed — DD-4: whether allowances enter the OT base has never been answered by ' +
    'customer finance; shipped default ot_base_includes_allowances=false. premium_denominator ' +
    'is held at basic_denominator (not the template default 1.7500) so the rule does not trip ' +
    'BR-3 / INV-16 denominator_inversion against itself.',
  income_tax:
    'unconfirmed — DD-5: income-tax brackets are not in the corpus; shipped default is the ' +
    "Jordan 2026 statutory brackets from public sources, pending the customer's accountant.",
  eos:
    'unconfirmed — DD-6: end-of-service formula and the SSC-enrolled share are open with legal ' +
    'counsel; shipped default: service years × last basic wage, one month per year; ' +
    'SSC-enrolled employees accrue only for pre-enrolment service.',
  billing_recognition:
    'unconfirmed — DD-8: the billing default when a contract is silent on Friday/PH recognition ' +
    'is open with customer commercial; shipped default public_holiday=recognised.',
  allowance_proration:
    'unconfirmed — DD-14: the general-allowance proration denominator is not evidenced in the ' +
    'corpus; shipped default: denominator=pattern_days, numerator=worked_days, pending BA + ' +
    'payroll accountant.',
  leave_policy:
    'unconfirmed — DD-15: the leave-tier accrual window is open with legal counsel + HR; ' +
    'shipped default accrual_window=per_contract_year.',
  rounding:
    'unconfirmed — DD-16: time-rounding granularity is open with customer payroll; shipped ' +
    'default granularity=nearest_quarter, applied_at=per_day. Phase 3 widened the template ' +
    'from one granularity to four and from one applied_at to two, so the choice DD-16 ' +
    'describes is now expressible; symmetric only — there is no always_up.',
  ot_authorization:
    'unconfirmed — third meeting §1.2: the customer called a blanket authorisation ' +
    'requirement unworkable («أي واحد بطلع نص ساعة زيادة بصير بده إضافة، بصير معقّدة») and ' +
    'phase-3 spec §3 nevertheless names `required` as the default. The two disagree, and the ' +
    'seed ships the spec\'s value rather than inventing a threshold nobody has agreed. ' +
    'Whoever confirms it is choosing between `required` and ' +
    '`required_above_threshold` with a real threshold_hours_per_period.',
  midnight_ph:
    'unconfirmed — DD-17: the midnight/PH bucket_source is open with customer payroll; shipped ' +
    'default bucket_source=overtime_first, plus the mandatory per-occurrence choice at run time.',
  correction_policy:
    'unconfirmed — DD-18: invoice correction policy per contract is open with customer ' +
    'commercial; shipped default policy=next_period_adjustment.',
}

/**
 * `requirements.md` §9.1's per-site money parameters, and spec §6.5's profile table.
 *
 * The baseline for every kind is the template's own Zod default (see the module header);
 * this function names only where a profile genuinely deviates, so a value that is not
 * given by §9.1 is never invented. In particular `pay_model` is NOT overridden: the
 * evaluators for the five new codes land in T06 (see `DD_NOTE.pay_model`).
 */
function flavorOverride(kind: RuleKind, flavor: ProfileFlavor): Record<string, unknown> {
  if (kind === 'ot_rule') {
    // The premium denominator is held at basic_denominator (not the template default
    // 1.7500) so the rule does not trip BR-3 / INV-16 against itself (DD_NOTE.ot_rule).
    const base: Record<string, unknown> = { premium_denominator: '1.0000' }
    // Golden's OT is priced on 290 rather than the contract salary (spec §6.5).
    if (flavor === 'GOLDEN') base.base_override = '290.0000'
    return base
  }
  // PD-360 (v2): the income-tax brackets are the `income_tax_bracket` TABLE now, read by
  // the template's `bracket_source = 'table'` default. The v1 parameter `brackets` stays in
  // the schema (a v1 rule still parses) but the seed no longer authors it, so a v2 rule
  // carries the template's own default `[]` and the run reads the effective-dated table.
  // The values themselves live in `p5/tax-brackets.ts` (`JORDAN_2026_INCOME_TAX_BRACKETS`),
  // which this file does not import: a seed-time literal here would be a second source.
  if (kind === 'income_tax') return {}

  // rest_proration (spec §6.5): Phosphate = none, Maint = monthly, Golden = weekly,
  // Shutdown = disabled (the flat cycle's pay ignores the roster).
  if (kind === 'rest_proration') {
    if (flavor === 'PHOSPHATE') return { weighting: 'none' }
    if (flavor === 'MAINT') return { weighting: 'monthly' }
    if (flavor === 'GOLDEN') return { weighting: 'weekly' }
    if (flavor === 'SHUTDOWN') return { enabled: false }
    return {}
  }

  // ss_policy (spec §6.5): the shifts sites ran «≥8» / «>15» on the full salary as a
  // logged site deviation from the statutory `by_employment_type`; the shutdown keeps
  // the statutory default.
  if (kind === 'ss_policy') {
    if (flavor === 'PHOSPHATE') {
      return { threshold_operator: 'gte', day_threshold: 8, pot_source: 'full_salary' }
    }
    if (flavor === 'MAINT') {
      return { threshold_operator: 'gt', day_threshold: 15, pot_source: 'full_salary' }
    }
    return {}
  }

  // holiday_allowance (spec §6.5): the shutdown's flat cycle ships none.
  if (kind === 'holiday_allowance') {
    if (flavor === 'SHUTDOWN') return { enabled: false }
    return {}
  }

  // BR-20 (phase-4 spec §2.5 and §6): the shutdown's flat cycle is the cohort whose pay
  // ignores the roster, so its site profile declares the 12 h standard day. The other
  // three keep the template default `null` — «no fallback» — and an unassigned day on
  // those sites stays rest-day work (spec §2.2). This is a PROFILE flavour, not a
  // system-wide default: the system rule set must keep `null` so a new site is not
  // silently given a declared day (spec §3's completeness warning is about a مقطوع
  // cohort WITHOUT one).
  if (kind === 'classification_source') {
    if (flavor === 'SHUTDOWN') return { standard_day_hours: '12.0000' }
    if (flavor === 'CHECKOUT') {
      return {
        source: 'checkout_threshold',
        standard_day_hours: '10.0000',
        regular_hours: '8.0000',
        checkout_bands: [
          { at: '19:00', ot_hours: '2.0000' },
          { at: '20:00', ot_hours: '3.0000' },
        ],
        night_bands: [
          { from: '20:00', to: '07:00', ot_hours: '2.0000' },
          { from: '20:00', to: '08:00', ot_hours: '3.0000' },
        ],
        weekday_as_holiday: [5],
        partial_hour_unit: '0.1',
        time_parsing: 'hh:mm',
      }
    }
    return {}
  }

  if (kind === 'billing_ot' && flavor === 'CHECKOUT') return { source: 'by_checkout_time' }

  if (kind === 'rest_day_multiplier') {
    if (flavor === 'PHOSPHATE') return { multiplier: '1.2500' } // shifts
    if (flavor === 'MAINT' || flavor === 'GOLDEN') return { multiplier: '1.0000' } // daily
    return {}
  }
  if (kind === 'ph_multiplier') {
    // "1/— daily": the daily-wage profiles carry no PH premium in the corpus.
    if (flavor === 'MAINT' || flavor === 'GOLDEN') return { enabled: false }
    return {}
  }
  return {}
}

export function buildRuleParameters(
  kind: RuleKind,
  flavor: ProfileFlavor,
  /**
   * PD-673 R9 / §12.0b: the seeded value of a `fingerprint_exempt_policy` depends on WHO
   * the rule targets — the exempt cohort seeds `fixed_salary_no_premiums` (the only
   * policy under which the flag means anything, §12.0), and `standard` stays the default
   * for every other target. Optional so every existing caller keeps its behaviour; the
   * seed passes its own targeting at each call site.
   */
  targeting?: Targeting,
): { parameters: Record<string, unknown>; notes: string | null } {
  if (kind === 'fingerprint_exempt_policy' && targeting) {
    return {
      parameters: fingerprintExemptPolicySeedParameters(targeting) as Record<string, unknown>,
      notes: DD_NOTE[kind] ?? null,
    }
  }
  const schema = TEMPLATE_PARAMETER_SCHEMAS[kind]
  const base = schema.parse({}) as Record<string, unknown>
  const parameters = { ...base, ...flavorOverride(kind, flavor) }
  return { parameters, notes: DD_NOTE[kind] ?? null }
}
