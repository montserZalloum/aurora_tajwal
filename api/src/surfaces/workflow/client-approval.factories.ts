import { createPgClientApprovalService } from './client-approval.service.js'
import type { ClientApprovalService } from './index.js'

/**
 * P6-T04 — the parallel client gate, `payroll_eligible` and the client-approval
 * item (`tasks.md` wave 1, spec §2.4/FR-WFL-4). Landed: returns
 * `PgClientApprovalService` (`client-approval.service.ts`). `reopenOnEdit` is the seam
 * phase 3's adjustment path and the roster-flip subscription both reach through
 * (`surfaces/workflow/subscriptions/edits.ts`).
 */
export function createClientApprovalService(): ClientApprovalService {
  return createPgClientApprovalService()
}
