import { TEMPLATE_PARAMETER_SCHEMAS, type RuleKind } from '@tajwal/contracts'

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

export type ProfileFlavor = 'system' | 'PHOSPHATE' | 'MAINT' | 'GOLDEN' | 'SHUTDOWN'

/**
 * Jordan's 2026 statutory personal income-tax brackets (DD-5), sourced from public
 * tax-guide summaries at seed time — 5% to JOD 5,000, then 10/15/20% on the next
 * three JOD 5,000 bands, 25% up to JOD 1,000,000, 30% above. This is the simple
 * bracket ladder the `income_tax` template models (`up_to`/`rate` pairs, `up_to:
 * null` the open top bracket); it does NOT include the JOD 9,000 personal exemption
 * or the 1% national-contribution surtax above JOD 200,000, neither of which the P0
 * schema has a parameter for. `brackets` is `unconfirmed` regardless of source
 * quality — DD-5 says the customer's accountant confirms it, not a public guide.
 */
const JORDAN_2026_INCOME_TAX_BRACKETS = [
  { up_to: '5000.0000', rate: '0.0500' },
  { up_to: '10000.0000', rate: '0.1000' },
  { up_to: '15000.0000', rate: '0.1500' },
  { up_to: '20000.0000', rate: '0.2000' },
  { up_to: '1000000.0000', rate: '0.2500' },
  { up_to: null, rate: '0.3000' },
]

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

/** `requirements.md` §9.1's "1.5/1.5 monthly; 1.25/1.5 shifts; 1/— daily" row. */
function flavorOverride(kind: RuleKind, flavor: ProfileFlavor): Record<string, unknown> {
  if (kind === 'ot_rule') return { premium_denominator: '1.0000' }
  if (kind === 'income_tax') return { brackets: JORDAN_2026_INCOME_TAX_BRACKETS }

  // BR-20 (phase-4 spec §2.5 and §6): the shutdown's flat cycle is the cohort whose pay
  // ignores the roster, so its site profile declares the 12 h standard day. The other
  // three keep the template default `null` — «no fallback» — and an unassigned day on
  // those sites stays rest-day work (spec §2.2). This is a PROFILE flavour, not a
  // system-wide default: the system rule set must keep `null` so a new site is not
  // silently given a declared day (spec §3's completeness warning is about a مقطوع
  // cohort WITHOUT one).
  if (kind === 'classification_source') {
    if (flavor === 'SHUTDOWN') return { standard_day_hours: '12.0000' }
    return {}
  }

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
): { parameters: Record<string, unknown>; notes: string | null } {
  const schema = TEMPLATE_PARAMETER_SCHEMAS[kind]
  const base = schema.parse({}) as Record<string, unknown>
  const parameters = { ...base, ...flavorOverride(kind, flavor) }
  return { parameters, notes: DD_NOTE[kind] ?? null }
}
