import type { CohortSource, CompletenessChecker } from './index.js'

/** The completeness check and its cohort source. Bodies land in P0-T12. */

export function createCompletenessChecker(_deps: { cohorts: CohortSource }): CompletenessChecker {
  throw new Error('createCompletenessChecker() is implemented by P0-T12')
}

/** Cohorts from packages/seed-data in P0; phase 1 replaces it with the contract source. */
export function createSeedCohortSource(): CohortSource {
  throw new Error('createSeedCohortSource() is implemented by P0-T12')
}
