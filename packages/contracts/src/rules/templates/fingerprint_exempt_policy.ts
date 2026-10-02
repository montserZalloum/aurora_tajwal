import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Who is exempt from fingerprint attendance (spec §2.3, §3) — v2 (PD-358).
 *
 * `standard` is the phase-0 policy: an exempt employee's day comes from the roster
 * rather than the device. Phase 5 adds `fixed_salary_no_premiums`: the short-circuit
 * of §2.3 under which basic = salary, no OT, no rest entitlement, allowances allowed
 * and hours are documentary.
 */
export const fingerprintExemptPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  policy: z.enum(['standard', 'fixed_salary_no_premiums']).default('standard'),
})
export type FingerprintExemptPolicyParameters = z.infer<typeof fingerprintExemptPolicyParameters>

/**
 * The minimum shape this module reads to decide WHO a rule is about. It is a structural
 * subset of `Targeting` rather than the imported type on purpose: a template module that
 * imported the whole targeting grammar would make the seed's decision depend on the
 * resolver's types, and the two are separate concerns.
 */
type SeedTargeting =
  | { all: SeedTargeting[] }
  | { any: SeedTargeting[] }
  | { not: SeedTargeting }
  | { attr: string; op: string; value: unknown }

/** «the rule MATCHES exempt people» — the same search the rule-save warning runs. */
function targetsExemptCohort(targeting: SeedTargeting): boolean {
  if ('all' in targeting) return targeting.all.some(targetsExemptCohort)
  if ('any' in targeting) return targeting.any.some(targetsExemptCohort)
  if ('not' in targeting) return !targetsExemptCohort(targeting.not)
  return targeting.attr === 'fingerprint_exempt' && targeting.op === 'eq' && targeting.value === true
}

/**
 * PD-673 R9 / study §12.0b (OD-6) — what a `fingerprint_exempt_policy` rule SEEDS AS,
 * decided by who it targets.
 *
 * ## Why the cohort changes the default
 * `standard` pays the exempt person's day from the roster rather than from a fixed
 * salary, and §12.0's predicate only passes when the resolved policy is
 * `fixed_salary_no_premiums`. A cohort rule seeded `standard` therefore seeds a
 * CONFIGURATION CONFLICT for every flagged monthly contract it covers — the person is
 * flagged, the rate is monthly, and the policy clause fails, so the contract is
 * attendance-based. Seeding the exempt cohort as the policy that makes the flag mean
 * anything is the whole point of the row.
 *
 * `standard` remains the default for EVERY other target, unchanged: the schema's own
 * `.default('standard')` still governs, and this function only overrides it when the
 * targeting names the exempt cohort.
 *
 * ## The search is deliberately loose, and INVERTS `not`
 * Any `{attr: 'fingerprint_exempt', op: 'eq', value: true}` ANYWHERE in the tree counts,
 * including inside a wider `all` — a rule that mentions the cohort inside a compound
 * condition still puts `standard` in front of flagged people. A `not` node is INVERTED,
 * because the question is who the rule MATCHES: a rule over `{not: {fingerprint_exempt
 * eq true}}` applies to NON-exempt people, and seeding it `standard` creates no conflict.
 * The matching rule-save warning (`api/src/kernel/rules/rule.service.ts`) runs the same
 * test, deliberately, so what seeds and what is warned about can never disagree.
 *
 * ## What it is NOT
 * Not a validation: saving the same rule as `standard` is still allowed, against a
 * mandatory reason (§12.0b A-9/A-10, `assertExemptPolicyConflictReasoned`). This only
 * decides the value a SEED starts from, so a fresh configuration is right by default and
 * a deliberate deviation is still expressible.
 */
export function fingerprintExemptPolicySeedParameters(targeting?: SeedTargeting): {
  enabled: boolean
  policy: 'standard' | 'fixed_salary_no_premiums'
} {
  const base = fingerprintExemptPolicyParameters.parse({}) as {
    enabled: boolean
    policy: 'standard' | 'fixed_salary_no_premiums'
  }
  if (targeting && targetsExemptCohort(targeting)) {
    return { ...base, policy: 'fixed_salary_no_premiums' }
  }
  return base
}
