import type { ClientApprovalService } from './index.js'

/** Per-record client approval is retired; attendance uses approval instances. */
export function createPgClientApprovalService(): ClientApprovalService {
  return {}
}
