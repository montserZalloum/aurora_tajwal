import type { EscalationJob } from './index.js'
import { createPgEscalationJob } from './escalation.job.js'

/**
 * P6-T09 — station and queue-kind escalation, client-side aging, `/approvals/stats`
 * and `/queue-slas` (`tasks.md` wave 2, spec §2.6). `closeBlockers` DELEGATES to
 * phase 5's `collectBlockers()` (PD-450, via `money/payroll/index.ts`'s barrel).
 */
export function createEscalationJob(): EscalationJob {
  return createPgEscalationJob()
}
