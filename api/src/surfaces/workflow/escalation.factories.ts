import type { EscalationJob } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P6-T09 — station and queue-kind escalation, client-side aging, `/approvals/stats`
 * and `/queue-slas` (`tasks.md` wave 2, spec §2.6). `closeBlockers` DELEGATES to
 * phase 5's `collectBlockers()` (PD-450) once T09 lands; it throws like the rest
 * until then.
 */
export function createEscalationJob(): EscalationJob {
  return {
    runStationEscalation: () => owedBy('EscalationJob.runStationEscalation', 'P6-T09'),
    runClientAging: () => owedBy('EscalationJob.runClientAging', 'P6-T09'),
    closeBlockers: () => owedBy('EscalationJob.closeBlockers', 'P6-T09'),
    stats: () => owedBy('EscalationJob.stats', 'P6-T09'),
  }
}
