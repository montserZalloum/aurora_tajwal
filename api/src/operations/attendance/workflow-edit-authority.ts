import type { Tx } from '../../platform/db/tx.js'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WorkflowEditAudit } from './records/sheet-change-hooks.js'

export type WorkflowEditAuthorityRequest = {
  tx: Tx
  legalEntityId: string
  contractId: string
  entryDate: string
  actorId: string
  realm: ScopeContext['principal']['realm']
}

export type WorkflowEditGrant = WorkflowEditAudit

export type WorkflowEditAuthorityResolver = (
  request: WorkflowEditAuthorityRequest,
) => Promise<WorkflowEditGrant | null>

let resolver: WorkflowEditAuthorityResolver | null = null

/** Workflow installs the returned-station check at module boot; attendance owns the call. */
export function registerWorkflowEditAuthorityResolver(next: WorkflowEditAuthorityResolver): void {
  resolver = next
}

export function mayEditViaWorkflow(
  request: WorkflowEditAuthorityRequest,
): Promise<WorkflowEditGrant | null> {
  return resolver ? resolver(request) : Promise.resolve(null)
}
