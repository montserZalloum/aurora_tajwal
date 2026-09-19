import type { ClosePolicyService } from './index.js'
import { createPgClosePolicyService } from './close-policy.service.js'

/**
 * P6-T11 — two-step close policy, segregation and the target-day alert
 * (`tasks.md` wave 2, spec §1.3/§2.7, needs phase 5's `accounting_period`).
 * PD-458: `workflow.closeBlockers()` IS phase 5's `collectBlockers()` and
 * `payroll.period.override_close` IS `override_blocker` — this service does not
 * re-declare either.
 */
export function createClosePolicyService(): ClosePolicyService {
  return createPgClosePolicyService()
}
