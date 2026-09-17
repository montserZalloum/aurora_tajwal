import type { DryRunEvaluator } from '../../kernel/rules/index.js'
import type { PayModelCode } from '@tajwal/contracts'
import type { PayModelPricer, PayrollEvaluator } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T06 owes this file — pay models: shifts, daily_wage (six variants), lump_sum,
 * all_or_prorate, flat_cycle; monthly re-hosted (spec §2.3, §3; tasks.md T06).
 *
 * `exact_amount` is full precision and `truncate(…, 4)` is INV-6's FIRST truncation site
 * (migration 0504's CHECK). `createPayrollDryRunEvaluator()` replaces phase 0's
 * `MonthlyEvaluator` behind the `DryRunEvaluator` shape, which RETIRES phase 0's dry-run
 * truncation sites.
 *
 * Routes this lane serves through `PayrollRunModule` (T05's module): the payslip lines it
 * prices are read on `GET /payslips/{id}` and shown on P-4. It owns no route of its own.
 */

export function createPayrollEvaluator(): PayrollEvaluator {
  return owedBy('PayrollEvaluator', 'P5-T06')
}

/** One pay model's pricer, resolved by code — `rate_source` resolving to the model. */
export function createPayModelPricer(code: PayModelCode): PayModelPricer {
  return owedBy(`PayModelPricer(${code})`, 'P5-T06')
}

export function createPayrollDryRunEvaluator(): DryRunEvaluator {
  return owedBy('PayrollDryRunEvaluator', 'P5-T06')
}
