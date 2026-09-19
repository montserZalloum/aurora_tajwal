import type {
  DataScopeGrant, RoleGrant, ScopeKind, UserRoleRow,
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
  held: DataScopeGrant[],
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
        { value: c.id, label: c.name_ar, hint: c.code, keywords: c.name_en ?? undefined }
      ))
    case 'site':
      return catalogues.sites.map((s) => (
        { value: s.id, label: s.name_ar, hint: s.code, keywords: s.name_en ?? undefined }
      ))
    case 'department': {
      const siteById = new Map(catalogues.sites.map((s) => [s.id, s] as const))
      return catalogues.departments.map((d) => {
        const site = siteById.get(d.site_id)
        return {
          value: d.id, label: d.name_ar,
          hint: site ? `${d.code} · ${site.name_ar}` : d.code,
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
