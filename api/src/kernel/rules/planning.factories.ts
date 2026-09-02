import type {
  ActivationService,
  CohortSource,
  CompletenessChecker,
  DryRunEvaluator,
  DryRunner,
} from './index.js'

/** Completeness, dry run and activation. Bodies land in P0-T12 and P0-T13. */

export function createCompletenessChecker(_deps: { cohorts: CohortSource }): CompletenessChecker {
  throw new Error('createCompletenessChecker() is implemented by P0-T12')
}

/** Cohorts from packages/seed-data in P0; phase 1 replaces it with the contract source. */
export function createSeedCohortSource(): CohortSource {
  throw new Error('createSeedCohortSource() is implemented by P0-T12')
}

export function createDryRunner(_deps: {
  evaluator: DryRunEvaluator
  cohorts: CohortSource
}): DryRunner {
  throw new Error('createDryRunner() is implemented by P0-T13')
}

/** The one evaluator phase 0 implements: pay_model.monthly (spec §2.6). */
export function createMonthlyEvaluator(): DryRunEvaluator {
  throw new Error('createMonthlyEvaluator() is implemented by P0-T13')
}

export function createActivationService(): ActivationService {
  throw new Error('createActivationService() is implemented by P0-T13')
}
