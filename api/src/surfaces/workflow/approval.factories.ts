import { createPgApprovalService } from './approval.service.js'
import type { ApprovalService } from './index.js'

/**
 * P6-T03 — the single-subject act/reject path, the queue and the history read
 * (`tasks.md` wave 1). Landed: returns `PgApprovalService`
 * (`approval.service.ts`), resolved FRESH inside every handler. `submit` and
 * `reopen` are the two methods phase 2 and phase 3's own creators/flip service
 * call across the module boundary (CONVENTIONS §1) — both are real now too.
 */
export function createApprovalService(): ApprovalService {
  return createPgApprovalService()
}
