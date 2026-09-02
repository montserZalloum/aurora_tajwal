import type { ActivationService, CohortSource, DryRunEvaluator, DryRunner } from './index.js'

/** The dry run, the monthly evaluator and activation. Bodies land in P0-T13. */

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
