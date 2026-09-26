import type { PayrollPreviewer } from './index.js'

/**
 * RE-008 / PD-568 — the payroll-preview registry, `dryRunEvaluatorRegistry`'s (PD-362)
 * own pattern applied to the SECOND money seam the new dry run needs.
 *
 * The kernel declares the seam and money/payroll registers the one real consumer at
 * boot (`PayrollRunModule`), so the kernel never imports money (CONVENTIONS §1). Keyed
 * by consumer name so a second `createTestApp()` construction in the same process
 * REPLACES the registration rather than stacking a duplicate — the same reason
 * `dryRunEvaluatorRegistry` is keyed the same way.
 */

export type PayrollPreviewerFactory = () => PayrollPreviewer

type Registration = { name: string; factory: PayrollPreviewerFactory }

let current: Registration | undefined

export const payrollPreviewRegistry = {
  register(name: string, factory: PayrollPreviewerFactory): PayrollPreviewerFactory | undefined {
    const previous = current?.factory
    current = { name, factory }
    return previous
  },
  /** The registered previewer, or `null` when nothing has registered one yet. */
  current(): PayrollPreviewer | null {
    return current ? current.factory() : null
  },
  consumer(): string | null {
    return current?.name ?? null
  },
}
