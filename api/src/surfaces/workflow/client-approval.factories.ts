import type { ClientApprovalService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P6-T04 — the parallel client gate, `payroll_eligible` and the client-approval
 * item (`tasks.md` wave 1, spec §2.4/FR-WFL-4). `reopenOnEdit` is the seam
 * phase 3's adjustment path and the roster flip (`ApprovalService.reopen`) both
 * reach through once T04 lands; it throws like the rest until then.
 */
export function createClientApprovalService(): ClientApprovalService {
  return {
    pending: () => owedBy('ClientApprovalService.pending', 'P6-T04'),
    reopenOnEdit: () => owedBy('ClientApprovalService.reopenOnEdit', 'P6-T04'),
  }
}
