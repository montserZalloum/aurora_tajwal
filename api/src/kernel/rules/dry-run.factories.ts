import { createPgActivationService } from './dry-run/activation.service.js'
import { createPgDryRunner } from './dry-run/dry-runner.js'
import { createMonthlyPayEvaluator } from './dry-run/monthly-evaluator.js'
import type { ActivationService, CohortSource, DryRunEvaluator, DryRunner } from './index.js'

/**
 * The dry run, the monthly evaluator and activation (P0-T13). Each factory here is a
 * thin binding onto its implementation in `./dry-run/*` — kept separate so a rebuild
 * of the evaluator or the runner never touches the names the other lanes' specs
 * import from `index.js`.
 */

export function createDryRunner(deps: { evaluator: DryRunEvaluator; cohorts: CohortSource }): DryRunner {
  return createPgDryRunner(deps)
}

/** The one evaluator phase 0 implements: pay_model.monthly (spec §2.6). */
export function createMonthlyEvaluator(): DryRunEvaluator {
  return createMonthlyPayEvaluator()
}

export function createActivationService(): ActivationService {
  return createPgActivationService()
}
