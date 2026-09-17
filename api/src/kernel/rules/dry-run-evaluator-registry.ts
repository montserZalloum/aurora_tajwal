import type { DryRunEvaluator } from './index.js'

/**
 * PD-362 — the dry-run evaluator registry, the `ruleSetActivationHooks` pattern
 * (P4-FIX-12b) applied to the money seam.
 *
 * The payroll evaluator lives in `money/payroll` (its pricers are money's), and the
 * kernel must never import money (CONVENTIONS §1). So the kernel DECLARES the seam and
 * `PayrollRunModule` REGISTERS the one consumer at boot; `createMonthlyEvaluator()` — the
 * name phase 0's three callers still use — returns whatever is registered, and throws an
 * error naming PD-362 when nothing is.
 *
 * Keyed by consumer name so a second `createTestApp()` construction in the same process
 * REPLACES the registration rather than stacking a duplicate.
 */

export type DryRunEvaluatorFactory = () => DryRunEvaluator

type Registration = { name: string; factory: DryRunEvaluatorFactory }

let current: Registration | undefined

export const dryRunEvaluatorRegistry = {
  /** Installs (or replaces) one consumer's evaluator factory; returns the one it replaced. */
  register(name: string, factory: DryRunEvaluatorFactory): DryRunEvaluatorFactory | undefined {
    const previous = current?.factory
    current = { name, factory }
    return previous
  },
  /** The registered evaluator, or a throw naming PD-362 when the process has none. */
  current(): DryRunEvaluator {
    if (!current) {
      throw new Error(
        'no dry-run evaluator registered — money/payroll registers one at boot (PD-362)',
      )
    }
    return current.factory()
  },
  /** The registered consumer's name, for a diagnostic; null before any registration. */
  consumer(): string | null {
    return current?.name ?? null
  },
}
