import type {
  DataScopeGrant, DataScopeRow, RoleGrant, ScopeKind, UserRoleRow,
} from '@tajwal/contracts'
import type { ClientRow, DepartmentRow, SiteRow, WorkPackageRow } from '../../../api/org'
import type { SearchSelectOption } from '../../../ui/SearchSelect'

// Sibling of A13Users.tsx; lives in A13/ so the screen glob in test/render.test.tsx
// (depth 2) sees exactly one A-13 page file. The dated-grant editor's PURE logic —
// no React, no hooks — lifted verbatim out of the page (behaviour-preserving refactor).

/** `data_scope.scope_kind` — the CHECK in 0005_iam.sql, in the order it lists them. */
export const SCOPE_KINDS: ScopeKind[] = ['legal_entity', 'client', 'site', 'department', 'work_package']

export const SCOPE_KIND_LABEL: Record<ScopeKind, string> = {
  legal_entity: 'كيان قانوني',
  client: 'عميل',
  site: 'موقع',
  department: 'قسم',
  work_package: 'حزمة عمل',
}

/**
 * `legal_entity`'s only row (0003's seed, `default_legal_entity_id()`): third meeting
 * §2.4 deferred multi-company operation, and `kernel/org/index.ts` records that no
 * screen offers a choice among legal entities yet — so this scope kind is not a picker,
 * it is this one fixed id shown as a locked selection (`org.legal_entity_one_default`
 * keeps it true at the database).
 */
export const DEFAULT_LEGAL_ENTITY: SearchSelectOption = {
  value: '00000000000000000000000000',
  label: 'تجوال',
  hint: 'TAJWAL — الكيان الافتراضي الوحيد',
}

export type GrantMode = 'role' | 'scope'

/**
 * The COMPLETE dated grant set, newest first (INV-10): the grants the account already
 * holds travel with the new one, closed periods included. A delta API produces an audit
 * trail that has to be replayed to be read, and dropping a period that ended deletes
 * the answer to "who could approve this in May".
 *
 * A WITHDRAWN grant (`withdrawn_at` set, 0110) is the one exception: it is still on
 * screen as history, but it is not held, and the server treats a grant the payload names
 * again as granted again (`setRoles` lifts `withdrawn_at`) — so sending it back would
 * revive it. It stays out of the set; the server leaves an unnamed withdrawn row as it is.
 */
export function buildRoleGrants(
  held: UserRoleRow[],
  pending: { roleId: string; validFrom: string; validTo: string },
): RoleGrant[] {
  const grants: RoleGrant[] = []
  if (pending.roleId && pending.validFrom) {
    grants.push({ role_id: pending.roleId, valid_from: pending.validFrom, valid_to: pending.validTo || null })
  }
  for (const grant of held) {
    if (grant.withdrawn_at !== null) continue
    grants.push({ role_id: grant.role_id, valid_from: grant.valid_from, valid_to: grant.valid_to })
  }
  return grants
}

/**
 * The scope half of the COMPLETE set (INV-10 — see `buildRoleGrants`). The pending
 * scope's `scope_ref` is trimmed before it is compared AND before it is sent: PD-46's
 * ancestor-chain matching in `kernel/iam/delegation.service.ts` reads `scope_ref`
 * literally, so surrounding whitespace would close the scope silently.
 */
export function buildScopeGrants(
  held: DataScopeRow[],
  pending: { scopeKind: ScopeKind; scopeRef: string; validFrom: string; validTo: string },
): DataScopeGrant[] {
  const scopes: DataScopeGrant[] = []
  if (pending.scopeRef.trim() && pending.validFrom) {
    scopes.push({
      scope_kind: pending.scopeKind,
      scope_ref: pending.scopeRef.trim(),
      valid_from: pending.validFrom,
      valid_to: pending.validTo || null,
    })
  }
  for (const grant of held) {
    if (grant.withdrawn_at !== null) continue
    scopes.push({
      scope_kind: grant.scope_kind,
      scope_ref: grant.scope_ref,
      valid_from: grant.valid_from,
      valid_to: grant.valid_to,
    })
  }
  return scopes
}

/**
 * WITHDRAWING a grant is the same PUT as adding one — the complete set, minus the row
 * being withdrawn (INV-10, PD-46): the server (`users.admin.service.ts`, `setRoles`)
 * closes the row it no longer finds in the payload — `valid_to = today`, `withdrawn_at`
 * stamped — and never deletes it, so the withdrawn grant stays on screen afterwards as
 * a period that ended. The row is matched on the same key the server matches on
 * (`role_id|valid_from|valid_to`), so two periods of the same role can be told apart.
 */
export function withdrawRoleGrant(held: UserRoleRow[], target: UserRoleRow): RoleGrant[] {
  return buildRoleGrants(
    held.filter((grant) => !sameRolePeriod(grant, target)),
    { roleId: '', validFrom: '', validTo: '' },
  )
}

function sameRolePeriod(a: UserRoleRow, b: UserRoleRow): boolean {
  return a.role_id === b.role_id && a.valid_from === b.valid_from && a.valid_to === b.valid_to
}

/** The scope half of a withdrawal — see `withdrawRoleGrant`; the server's key here is
 *  `scope_kind|scope_ref|valid_from|valid_to` (`setScopes`). */
export function withdrawScopeGrant(held: DataScopeRow[], target: DataScopeRow): DataScopeGrant[] {
  return buildScopeGrants(
    held.filter((grant) => !sameScopePeriod(grant, target)),
    { scopeKind: 'site', scopeRef: '', validFrom: '', validTo: '' },
  )
}

function sameScopePeriod(a: DataScopeRow, b: DataScopeRow): boolean {
  return (
    a.scope_kind === b.scope_kind && a.scope_ref === b.scope_ref
    && a.valid_from === b.valid_from && a.valid_to === b.valid_to
  )
}

/**
 * The scope editor's «مرجع الصف» options (§2.8): one options source per `scope_kind`,
 * so a grant can never carry a code that does not resolve to a real row (PD-46's
 * ancestor-chain matching in `kernel/iam/delegation.service.ts` reads `scope_ref`
 * literally — a typo used to close the scope silently instead of failing loudly).
 */
export function scopeRefOptionsFor(
  kind: ScopeKind,
  catalogues: {
    clients: ClientRow[]
    sites: SiteRow[]
    departments: DepartmentRow[]
    workPackages: WorkPackageRow[]
  },
): SearchSelectOption[] {
  switch (kind) {
    case 'legal_entity':
      return [DEFAULT_LEGAL_ENTITY]
    case 'client':
      return catalogues.clients.map((c) => (
        { value: c.id, label: c.name_ar, keywords: c.name_en ?? undefined }
      ))
    case 'site': {
      const clientById = new Map(catalogues.clients.map((client) => [client.id, client] as const))
      return catalogues.sites.map((s) => {
        const client = clientById.get(s.client_id)
        return {
          value: s.id,
          label: s.name_ar,
          hint: client?.name_ar,
          keywords: [s.name_en, client?.name_en].filter(Boolean).join(' ') || undefined,
        }
      })
    }
    case 'department': {
      const siteById = new Map(catalogues.sites.map((s) => [s.id, s] as const))
      return catalogues.departments.map((d) => {
        const site = siteById.get(d.site_id)
        return {
          value: d.id, label: d.name_ar,
          hint: site ? `${site.name_ar} · ${d.opened_on}${d.closed_on ? `–${d.closed_on}` : ''}` : `${d.opened_on}${d.closed_on ? `–${d.closed_on}` : ''}`,
          keywords: d.name_en ?? undefined,
        }
      })
    }
    case 'work_package':
      return catalogues.workPackages.map((w) => (
        { value: w.id, label: w.name, hint: w.po_number ?? undefined }
      ))
    default:
      return []
  }
}

/** A grant is a PERIOD (PD-46); one whose `valid_to` is today or earlier has CLOSED. */
export function isEnded(validTo: string | null, today: string): boolean {
  return validTo !== null && validTo <= today
}

/**
 * Nothing left of this grant to withdraw: its period ended, or somebody withdrew it
 * (0110 — a withdrawal on the grant's own first day leaves `valid_to` open, so the
 * dates alone would still call it live). What every «سارٍ / منتهٍ» badge and every
 * «سحب» button in A-13 reads.
 */
export function isClosed(grant: { valid_to: string | null; withdrawn_at: string | null }, today: string): boolean {
  return grant.withdrawn_at !== null || isEnded(grant.valid_to, today)
}

/**
 * A `data_scope` row's readable name (PD-46's `scope_ref` is an id, not a label): the
 * same four catalogues `scopeRefOptionsFor` resolves the picker from, keyed by id so
 * every reference column — the main users table and the grant editor alike — shows the
 * name it resolves to instead of the id. An archived or unavailable reference gets an
 * explicit kind label rather than exposing an opaque identifier.
 */
export function scopeRefLabel(
  scope: DataScopeRow,
  names: {
    clientNameById: Map<string, string>
    siteNameById: Map<string, string>
    departmentNameById: Map<string, string>
    workPackageNameById: Map<string, string>
  },
): string {
  if (scope.scope_label) return scope.scope_label
  switch (scope.scope_kind) {
    case 'legal_entity': return DEFAULT_LEGAL_ENTITY.label
    case 'client': return names.clientNameById.get(scope.scope_ref) ?? '—'
    case 'site': return names.siteNameById.get(scope.scope_ref) ?? '—'
    case 'department': return names.departmentNameById.get(scope.scope_ref) ?? '—'
    case 'work_package': return names.workPackageNameById.get(scope.scope_ref) ?? '—'
    default: return '—'
  }
}
