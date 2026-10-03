import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { createAuthService, type ScopeContext } from '../../kernel/iam/index.js'
import type { Tx } from '../../platform/db/tx.js'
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

/** The permission an attendance write may be made on, and the one a returned grant stands in for. */
export type AttendanceEditPermission =
  | 'attendance.attendance_record.manage'
  | 'attendance.adjustment.create'

/**
 * PD-654: «does this principal get to make this edit, and if so, under whose authority?»
 *
 * **THE SAME THREE ANSWERS `manual-entry.service.ts` has always given, in the same order, with the
 * same refusal** — the permission, else a returned internal approval station, else 403
 * `PermissionDenied`. It is extracted here rather than written per caller because the WS-D1
 * refactor split the manual grid's single door into several, and each new door answered only the
 * RECORD question («is there a grant to stamp?») and silently dropped the AUTHORISATION one. A
 * principal with neither the permission nor a returned station was therefore able to write through
 * the new doors — the exact caller `manual-entry.service.ts:105` refuses.
 *
 * `can()` is the SAME short-circuit as before, and it is load-bearing in both directions: a
 * privileged principal is not asked for a grant (so its writes carry no `workflow_edit` block, and
 * stay byte-identical to main), and a returned holder is not asked for a permission it does not
 * have. Only the third case throws.
 */
export async function authorizeWorkflowEdit(request: {
  tx: Tx
  principal: ScopeContext['principal']
  permissionCode: AttendanceEditPermission
} & WorkflowEditAuthorityRequest): Promise<WorkflowEditGrant | null> {
  if (createAuthService().can(request.principal, request.permissionCode)) return null
  const grant = await mayEditViaWorkflow(request)
  if (grant) return grant
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: `this action requires ${request.permissionCode} or an eligible returned internal approval station`,
    details: { required: [request.permissionCode] },
  })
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
