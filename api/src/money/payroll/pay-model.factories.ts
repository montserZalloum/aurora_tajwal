import type { PayModelCode } from '@tajwal/contracts'
import type { DryRunEvaluator } from '../../kernel/rules/index.js'
import { dryRunEvaluatorRegistry, payrollPreviewRegistry } from '../../kernel/rules/index.js'
import { createPayrollDryRunEvaluator as createDryRunEvaluator } from './dry-run-adapter.js'
import { createPayrollEvaluator as createEvaluator } from './evaluator.js'
import type { PayModelPricer, PayrollEvaluator } from './index.js'
import { createPayrollPreviewer } from './run/preview.js'
import { payModelPricerFor } from './templates/pay-model/index.js'

/**
 * P5-T06 — the six pay models (spec §2.3, §3), the evaluator that assembles a
 * contract-period's lines, and the dry run re-hosted on the same pricer.
 *
 * `exact_amount` is full precision and the line builder's cut to 4 dp is INV-6's FIRST
 * truncation site (migration 0504's CHECK). `createPayrollDryRunEvaluator()` replaces
 * phase 0's `MonthlyEvaluator` behind the `DryRunEvaluator` shape, which retired phase 0's
 * two truncation sites.
 */

export function createPayrollEvaluator(): PayrollEvaluator {
  return createEvaluator()
}

/** One pay model's pricer, resolved by code — `rate_source` resolving to the model. */
export function createPayModelPricer(code: PayModelCode): PayModelPricer {
  return payModelPricerFor(code)
}

export function createPayrollDryRunEvaluator(): DryRunEvaluator {
  return createDryRunEvaluator()
}

/**
 * PD-362 — register this module's dry-run evaluator on the kernel's seam. Called from
 * `PayrollRunModule`'s constructor at boot, from the seed (which runs outside Nest), and
 * from a spec that never boots `AppModule` but calls `createMonthlyEvaluator()`.
 */
export function registerPayrollDryRunEvaluator(): void {
  dryRunEvaluatorRegistry.register('payroll', createDryRunEvaluator)
}

/**
 * RE-008 (PD-568) — registers this module's `PayrollPreviewer` on the kernel's second
 * money seam, the `dryRunEvaluatorRegistry` pattern applied again. Called from
 * `PayrollRunModule`'s constructor at boot, same as `registerPayrollDryRunEvaluator`.
 */
export function registerPayrollPreviewer(): void {
  payrollPreviewRegistry.register('payroll', createPayrollPreviewer)
}
