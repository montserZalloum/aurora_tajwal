import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'

/**
 * kernel/iam — realms, roles, permissions, dated grants, data scopes, field
 * visibility, sessions (PRD §3.2.9, §7.3; spec §2.8).
 *
 * Signatures are fixed here in P0-T04 so the gate specs have something to call and
 * the P0-T07 brief has no room to invent a different shape. The bodies throw.
 */

export type Realm = 'staff' | 'external'

export type Principal = {
  userAccountId: string
  realm: Realm
  roles: readonly string[]
  permissions: readonly string[]
  legalEntityId: string
}

export type ScopeKind = 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'

/**
 * The scopes a request may read. Built per request from the dated `data_scope` rows
 * and injected. Its absence is not "unrestricted" — it is a bug, and `scoped()`
 * throws rather than returning everything, because a query that quietly loses its
 * predicate is how one site's supervisor ends up looking at another site's payroll.
 */
export type ScopeContext = {
  principal: Principal
  scopes: ReadonlyArray<{ kind: ScopeKind; ref: string }>
  /** The business date the scopes are evaluated as-of. */
  asOf: string
}

export class MissingScopeContext extends DomainError {
  constructor(where: string) {
    super({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'استعلام بدون نطاق بيانات',
      messageEn: `query built without a ScopeContext: ${where}`,
      details: { where },
    })
  }
}

export type ScopedQuery = { text: string; values: unknown[] }

/**
 * Appends the mandatory scope predicate to a query. `entityScopeColumns` maps a
 * scope kind onto the column that carries it for this entity; a kind the entity does
 * not carry is not filtered on.
 */
export function scoped(
  query: ScopedQuery,
  ctx: ScopeContext | undefined,
  _entityScopeColumns: Partial<Record<ScopeKind, string>>,
): ScopedQuery {
  // The missing-context guard is CONTRACT, not implementation, so it is live from
  // day one: an unscoped query must never be answerable, not even by an unfinished
  // build. `where` names the query so the 500 points at the caller that forgot.
  if (!ctx) throw new MissingScopeContext(query.text.slice(0, 120))
  throw new Error('scoped() is implemented by P0-T07')
}

export type Visibility = 'visible' | 'masked' | 'hidden'

/** What a masked field looks like on the wire. The UI has no path that can un-mask it. */
export const MASKED_VALUE = '•••'

/**
 * Applies field visibility server-side: `masked` becomes MASKED_VALUE with metadata,
 * `hidden` removes the key entirely. Applied in the response serialiser, so a value
 * the caller may not see never reaches the client at all.
 */
export function project<T extends Record<string, unknown>>(
  _entity: string,
  _row: T,
  _ctx: ScopeContext,
): Record<string, unknown> {
  throw new Error('project() is implemented by P0-T07')
}

export type LoginInput = { realm: Realm; login: string; password: string }
export type SessionInfo = { id: string; userAccountId: string; realm: Realm; expiresAt: string }

export type MeResponse = {
  user: { id: string; login: string; display_name: string }
  realm: Realm
  roles: string[]
  permissions: string[]
  scopes: Array<{ kind: ScopeKind; ref: string }>
  field_visibility: Record<string, Record<string, Visibility>>
}

export abstract class AuthService {
  abstract login(input: LoginInput, meta: { ip?: string; userAgent?: string }): Promise<SessionInfo>
  abstract logout(sessionId: string): Promise<void>
  abstract me(sessionId: string): Promise<MeResponse>
  /**
   * Realm check precedes role check. A session in the external realm can never
   * satisfy a staff permission, even if a staff role row was inserted for it
   * directly — which the gate test does, on purpose.
   */
  abstract can(principal: Principal, permission: string): boolean
}

// ------------------------------------------------------------------ factories
export function createAuthService(): AuthService {
  throw new Error('createAuthService() is implemented by P0-T07')
}

/** Builds the per-request scope context from the dated data_scope rows. */
export function buildScopeContext(_sessionId: string, _asOf: string): Promise<ScopeContext> {
  throw new Error('buildScopeContext() is implemented by P0-T07')
}
