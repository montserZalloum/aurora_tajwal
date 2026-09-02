import type { CohortSource } from '../rules/index.js'
import type { IdentityResolver, ResolverDeps } from './index.js'

/** P1-T07's factories. See `contract.factories.ts` for why they are not in `index.ts`. */
export function createIdentityResolver(_deps: ResolverDeps): IdentityResolver {
  throw new Error('P1-T07 has not run: identity resolution is declared but not implemented')
}

/**
 * REPLACES phase 0's `SeedCohortSource` as the registered `CohortSource` (spec §2.6): the
 * distinct vectors over live `employment_contract` ⋈ `person` ⋈ `site` ⋈ `commercial_contract`
 * for the period, reduced to equivalence classes by the FULL vector.
 *
 * `person_id` and `fingerprint_exempt` are IN that vector, and that is the entire point of
 * the replacement (PRD §4.6, third meeting §5.3). The previous vendor's check enumerated
 * the four attributes that were convenient and never saw a person-scope rule or an exempt
 * cohort at all — so it certified a set complete while a man was excluded by name from the
 * one rule that covered him. Drafts and archived persons are out; the seed source stays
 * for phase 0's own tests.
 */
export function createContractCohortSource(): CohortSource {
  throw new Error('P1-T07 has not run: the contract cohort source is declared but not implemented')
}
