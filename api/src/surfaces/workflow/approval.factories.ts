import type { ApprovalService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P6-T03 — the single-subject act/reject path, the queue and the history read
 * (`tasks.md` wave 1). `submit` and `reopen` are the two methods phase 2 and
 * phase 3's own creators/flip service call across the module boundary
 * (CONVENTIONS §1) once this lane lands; both throw exactly like the rest until
 * then, so the cross-module caller's own spec is red for the right reason
 * rather than for a missing export.
 */
export function createApprovalService(): ApprovalService {
  return {
    submit: () => owedBy('ApprovalService.submit', 'P6-T03'),
    act: () => owedBy('ApprovalService.act', 'P6-T03'),
    reject: () => owedBy('ApprovalService.reject', 'P6-T03'),
    history: () => owedBy('ApprovalService.history', 'P6-T03'),
    queue: () => owedBy('ApprovalService.queue', 'P6-T03'),
    reopen: () => owedBy('ApprovalService.reopen', 'P6-T03'),
  }
}
