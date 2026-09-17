import { createPgActivationService } from './dry-run/activation.service.js'
import { createPgDryRunner } from './dry-run/dry-runner.js'
import { dryRunEvaluatorRegistry } from './dry-run-evaluator-registry.js'
import type { ActivationService, CohortSource, DryRunEvaluator, DryRunner } from './index.js'

/**
 * The dry run and activation (P0-T13), and the dry-run evaluator SEAM (PD-362).
 *
 * `createMonthlyEvaluator()` keeps the name phase 0's three callers use
 * (`rostering/flip/pay-impact.ts`, `rule-set.controller.ts`, `db/seed/system-rule-set.ts`)
 * and its signature; since PD-362 it returns the evaluator registered on
 * `dryRunEvaluatorRegistry`. `money/payroll` registers its `PayrollEvaluator` behind the
 * `DryRunEvaluator` shape at boot (and the seed registers it explicitly), so the kernel
 * never imports money. An unregistered process throws an error naming PD-362 — a factory
 * that returned a plausible stub would let a caller answer for an evaluator nobody wrote.
 */

export function createDryRunner(deps: { evaluator: DryRunEvaluator; cohorts: CohortSource }): DryRunner {
  return createPgDryRunner(deps)
}

/** The registered dry-run evaluator (PD-362). Throws when the process registered none. */
export function createMonthlyEvaluator(): DryRunEvaluator {
  return dryRunEvaluatorRegistry.current()
}

export function createActivationService(): ActivationService {
  return createPgActivationService()
}
