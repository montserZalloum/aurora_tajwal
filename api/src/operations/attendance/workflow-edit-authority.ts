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

/**
 * The `after` block an audit row carries when the write happened under returned-holder authority.
 *
 * SPREAD THIS, DO NOT RETURN IT — an audit `after` holds the write's own material too, so the
 * block has to add itself: `...workflowEditAuditBlock(grant)`.
 *
 * It exists because `WorkflowEditAudit` is the INTERNAL grant shape (camelCase, because it is a
 * TypeScript object) while an audit row is a persisted, externally-readable document, and the two
 * have never agreed on spelling. `manual-entry.service.ts` has always done this conversion inline;
 * a second and a third writer had no shared way to do the same thing, and each one reached for the
 * grant's own field names instead — which produced an audit row with `instanceId` in it, a key no
 * reader of this system looks for. One function, one spelling.
 */
export function workflowEditAuditBlock(grant: WorkflowEditGrant | null | undefined): Record<string, unknown> {
  return grant
    ? {
        workflow_edit: {
          instance_id: grant.instanceId,
          cycle: grant.cycle,
          ...(grant.actingForUserId ? { acting_for_user_id: grant.actingForUserId } : {}),
        },
      }
    : {}
}
