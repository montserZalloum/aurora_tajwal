import type { DayFactsPreviewer } from './index.js'

/**
 * RE-008 / PD-568/569 (27 Sep 2026 follow-up) — the day-facts preview registry, the SAME
 * pattern as `dryRunEvaluatorRegistry` (PD-362) and `payrollPreviewRegistry` (PD-568): the
 * kernel declares the seam, `operations/attendance` registers the one real consumer at
 * boot (`AttendanceGridModule`), so the kernel never imports `operations/*`
 * (CONVENTIONS §1). Keyed by consumer name so a second `createTestApp()` construction in
 * the same process REPLACES the registration rather than stacking a duplicate.
 */

export type DayFactsPreviewerFactory = () => DayFactsPreviewer

type Registration = { name: string; factory: DayFactsPreviewerFactory }

let current: Registration | undefined

export const dayFactsPreviewRegistry = {
  register(name: string, factory: DayFactsPreviewerFactory): DayFactsPreviewerFactory | undefined {
    const previous = current?.factory
    current = { name, factory }
    return previous
  },
  /** The registered previewer, or `null` when nothing has registered one yet. */
  current(): DayFactsPreviewer | null {
    return current ? current.factory() : null
  },
  consumer(): string | null {
    return current?.name ?? null
  },
}
