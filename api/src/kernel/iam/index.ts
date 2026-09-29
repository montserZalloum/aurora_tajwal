import { verify } from 'argon2'
import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'

/**
 * kernel/iam — realms, roles, permissions, dated grants, data scopes, field
 * visibility, sessions (PRD §3.2.9, §7.3; spec §2.8).
 *
 * Signatures were fixed in P0-T04 so the gate specs had something to call; the
 * bodies are P0-T07. Everything goes through the app-role pool
 * (platform/db/pool.ts): the database is where the privilege floor lives, so
 * the service runs with the same least privilege as any other runtime code.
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
 * A request's field-visibility map, entity → field → visibility, already folded
 * across the principal's roles to the most restrictive. Loaded once per request
 * by `buildScopeContext()` and treated as read-only afterwards.
 */
export type FieldVisibilityMap = Record<string, Record<string, Visibility>>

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
  /**
   * Server-side projection input for `project()`. Absent on a hand-built
   * context, where every field projects as visible (PD-25).
   */
  fieldVisibility?: FieldVisibilityMap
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

/** 401. Deliberately says nothing about which part of the credential failed. */
/**
 * PD-475: CORRECT credentials on a `suspended` account — a lapsed re-verification
 * (spec §2.9) or a contract cascade — are told why, so the rep asks the sponsor rather
 * than the help desk; nothing is revealed to a caller who does not hold the password
 * (a wrong password on the same account stays `InvalidCredentials`). Other non-active
 * states (`invited`, `deactivated`) keep the phase-1 answer.
 */
export class AccountSuspended extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.AccountSuspended,
      status: 403,
      messageAr: 'حسابك معلَّق: انتهت مدة إعادة التحقق أو انتهى عقد العميل — تواصل مع الجهة الراعية لإعادة التحقق',
      messageEn: 'the account is suspended (re-verification lapsed or the contract ended) — ask your sponsor to re-verify',
    })
  }
}

export class InvalidCredentials extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.InvalidCredentials,
      status: 401,
      messageAr: 'بيانات الدخول غير صحيحة',
      messageEn: 'invalid realm, login or password',
    })
  }
}

/** 429. The lock binds the correct password too, or it only slows down losers. */
export class AccountLocked extends DomainError {
  constructor(lockedUntil: Date) {
    super({
      code: DOMAIN_ERROR_CODES.AccountLocked,
      status: 429,
      messageAr: 'الحساب مقفل مؤقتاً بعد محاولات دخول فاشلة متكررة',
      messageEn: 'too many failed attempts; the account is locked',
      details: { locked_until: lockedUntil.toISOString() },
    })
  }
}

/** 401. A revoked or expired session row is not a session (PD-3). */
export class SessionInvalid extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.SessionInvalid,
      status: 401,
      messageAr: 'الجلسة غير صالحة أو منتهية',
      messageEn: 'the session row is revoked or expired',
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
  entityScopeColumns: Partial<Record<ScopeKind, string>>,
): ScopedQuery {
  // The missing-context guard is CONTRACT, not implementation, so it is live from
  // day one: an unscoped query must never be answerable, not even by an unfinished
  // build. `where` names the query so the 500 points at the caller that forgot.
  if (!ctx) throw new MissingScopeContext(query.text.slice(0, 120))

  const values = [...query.values]
  const clauses: string[] = []
  for (const [kind, column] of Object.entries(entityScopeColumns) as Array<[ScopeKind, string]>) {
    // The scope refs are DATA (they arrive from `data_scope`, edited by an admin
    // screen), so they travel in `values` and never in the text. The column name
    // is the caller's own code-side constant, which is the only thing that may
    // ever be interpolated here.
    const refs = [...new Set(ctx.scopes.filter((s) => s.kind === kind).map((s) => s.ref))]
    if (refs.length === 0) {
      // The entity carries this dimension and the context grants nothing on it.
      // Fail closed: an absent scope narrows to no rows, never to all rows.
      clauses.push('FALSE')
      continue
    }
    const first = values.length + 1
    clauses.push(`${column} IN (${refs.map((_, i) => `$${first + i}`).join(', ')})`)
    values.push(...refs)
  }
  if (clauses.length === 0) return { text: query.text, values }
  // The caller's own WHERE survives; its placeholders keep their numbers because
  // the scope predicates always take the numbers after the existing values.
  const connector = /\bwhere\b/i.test(query.text) ? 'AND' : 'WHERE'
  return { text: `${query.text} ${connector} ${clauses.join(' AND ')}`, values }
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
  entity: string,
  row: T,
  ctx: ScopeContext,
): Record<string, unknown> {
  const visibility = ctx.fieldVisibility?.[entity]
  const projected: Record<string, unknown> = {}
  // A `_masked` map from field name to true, so the client can tell "masked for
  // you" from "not recorded" — without the value, a hash, or even a length ever
  // leaving the server. Hidden fields are named nowhere: a null or a metadata
  // mention would still confirm the field exists.
  const masked: Record<string, true> = {}
  for (const [key, value] of Object.entries(row)) {
    // PD-25: no field_visibility row means visible. The matrix suite is the
    // failing-closed half of that decision — a sensitive field with no row for
    // a role fails the suite rather than leaking.
    const rule = visibility?.[key] ?? 'visible'
    if (rule === 'hidden') continue
    if (rule === 'masked') {
      projected[key] = MASKED_VALUE
      masked[key] = true
      continue
    }
    projected[key] = value
  }
  if (Object.keys(masked).length > 0) projected['_masked'] = masked
  return projected
}

export type LoginInput = { realm: Realm; login: string; password: string }
export type SessionInfo = { id: string; userAccountId: string; realm: Realm; expiresAt: string }

export type MeResponse = {
  user: { id: string; login: string; display_name: string }
  realm: Realm
  roles: string[]
  role_names_ar: string[]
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

// ------------------------------------------------------------------ internals

// PD-27: five failures, then a fifteen-minute lock. Both are configuration, not
// constants of nature — the gate asserts the property, not the numbers.
const LOGIN_MAX_FAILURES = Number(process.env.LOGIN_MAX_FAILURES ?? 5)
const LOGIN_LOCK_MINUTES = Number(process.env.LOGIN_LOCK_MINUTES ?? 15)
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS ?? 12)
// Phase-6 spec §7: portal sessions have their own shorter exposure window.
const EXTERNAL_SESSION_TTL_HOURS = Number(process.env.EXTERNAL_SESSION_TTL_HOURS ?? 8)

/**
 * The modules the external realm may touch. Its whole surface is the portals
 * module (PRD §2.3 and §7.3: a "separate external-user realm for the client
 * portal"); every kernel, operations, money and other surfaces module is
 * staff-only. Derived from the permission code rather than stored, so `can()`
 * needs no round-trip and refuses a hand-forged Principal exactly like a loaded
 * one. A module gains external permissions only by being named here.
 */
const EXTERNAL_PERMISSION_MODULES: ReadonlySet<string> = new Set(['portals'])

function permissionRealm(code: string): Realm {
  return EXTERNAL_PERMISSION_MODULES.has(code.split('.')[0] ?? '') ? 'external' : 'staff'
}

type LiveSession = {
  id: string
  userAccountId: string
  realm: Realm
  legalEntityId: string
  login: string
  displayName: string
}

/**
 * The session row is the truth (PD-3): revoked or expired means the id in the
 * signed cookie is worth nothing, however fresh the cookie itself looks.
 */
async function loadLiveSession(sessionId: string): Promise<LiveSession> {
  const { rows } = await appPool().query<{
    id: string
    user_account_id: string
    realm: Realm
    legal_entity_id: string
    login: string
    display_name: string
  }>(
    `SELECT s.id, s.user_account_id, s.realm, ua.legal_entity_id, ua.login, ua.display_name
       FROM session s
       JOIN user_account ua ON ua.id = s.user_account_id
      WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [sessionId],
  )
  const row = rows[0]
  if (!row) throw new SessionInvalid()
  return {
    id: row.id,
    userAccountId: row.user_account_id,
    realm: row.realm,
    legalEntityId: row.legal_entity_id,
    login: row.login,
    displayName: row.display_name,
  }
}

const RESTRICTION: Record<Visibility, number> = { visible: 0, masked: 1, hidden: 2 }

/**
 * Permissions union; visibility does not. Roles accumulate over a career, and if
 * the widest role won, the way to read a national ID would be to collect roles —
 * so two roles disagreeing resolve to the more restrictive.
 */
function foldVisibility(
  rows: ReadonlyArray<{ entity: string; field: string; visibility: Visibility }>,
): FieldVisibilityMap {
  const map: FieldVisibilityMap = {}
  for (const row of rows) {
    const entity = (map[row.entity] ??= {})
    const current = entity[row.field]
    if (current === undefined || RESTRICTION[row.visibility] > RESTRICTION[current]) {
      entity[row.field] = row.visibility
    }
  }
  return map
}

/**
 * Builds the principal and the scopes from the grants live on `asOf` — and only
 * those. Grants are dated precisely so that "yesterday's cover arrangement is
 * gone today" needs nobody to remember revoking it (spec §2.8).
 */
async function contextFromSession(
  session: LiveSession,
  asOf: string,
): Promise<ScopeContext & { roleNamesAr: string[] }> {
  const pool = appPool()

  // Role grants are additionally realm-bound: a grant whose role belongs to the
  // other realm is not loaded at all, so `me()` can never advertise it and the
  // permissions below never contain it. `can()` applies the same gate again on
  // its own, because a Principal is data and can be assembled by hand.
  const roles = await pool.query<{ id: string; code: string; name_ar: string }>(
    `SELECT r.id, r.code, r.name_ar
       FROM user_role ur
       JOIN role r ON r.id = ur.role_id
      WHERE ur.user_account_id = $1
        AND r.realm = $2
        AND ur.withdrawn_at IS NULL
        AND ur.valid_from <= $3
        AND (ur.valid_to IS NULL OR $3 < ur.valid_to)
      ORDER BY r.code`,
    [session.userAccountId, session.realm, asOf],
  )
  const roleIds = roles.rows.map((r) => r.id)

  let permissionRows: Array<{ code: string }> = []
  let visibilityRows: Array<{ entity: string; field: string; visibility: Visibility }> = []
  if (roleIds.length > 0) {
    permissionRows = (
      await pool.query<{ code: string }>(
        `SELECT DISTINCT p.code
           FROM role_permission rp
           JOIN permission p ON p.id = rp.permission_id
          WHERE rp.role_id = ANY($1)
          ORDER BY p.code`,
        [roleIds],
      )
    ).rows
    visibilityRows = (
      await pool.query<{ entity: string; field: string; visibility: Visibility }>(
        'SELECT entity, field, visibility FROM field_visibility WHERE role_id = ANY($1)',
        [roleIds],
      )
    ).rows
  }

  const scopes = await pool.query<{ scope_kind: ScopeKind; scope_ref: string }>(
    `SELECT scope_kind, scope_ref
       FROM data_scope
      WHERE user_account_id = $1
        AND withdrawn_at IS NULL
        AND valid_from <= $2
        AND (valid_to IS NULL OR $2 < valid_to)
      ORDER BY scope_kind, scope_ref`,
    [session.userAccountId, asOf],
  )

  return {
    principal: {
      userAccountId: session.userAccountId,
      realm: session.realm,
      roles: roles.rows.map((r) => r.code),
      permissions: permissionRows.map((r) => r.code),
      legalEntityId: session.legalEntityId,
    },
    scopes: scopes.rows.map((s) => ({ kind: s.scope_kind, ref: s.scope_ref })),
    asOf,
    fieldVisibility: foldVisibility(visibilityRows),
    roleNamesAr: roles.rows.map((r) => r.name_ar),
  }
}

type AuthAuditEvent = {
  actorId: string | null
  realm: Realm
  action: 'login' | 'logout' | 'login_failed'
  entityId: string | null
  ip?: string
}

const AUTH_AUDIT_SQL =
  'INSERT INTO audit_event (id, actor_id, legal_entity_id, realm, entity_type, entity_id, action, ip) ' +
  "SELECT $1, $2, COALESCE((SELECT u.legal_entity_id FROM user_account u WHERE u.id = $2), " +
  "default_legal_entity_id()), $3, 'user_account', $4, $5, $6"

function authAuditParams(event: AuthAuditEvent): unknown[] {
  return [ulid(), event.actorId, event.realm, event.entityId, event.action, event.ip ?? null]
}

/** The failure-path audit write: commits on its own, because the throw follows it. */
async function writeAuthAudit(event: AuthAuditEvent): Promise<void> {
  await appPool().query(AUTH_AUDIT_SQL, authAuditParams(event))
}

class PgAuthService extends AuthService {
  async login(input: LoginInput, meta: { ip?: string; userAgent?: string }): Promise<SessionInfo> {
    const pool = appPool()
    // `user_account` is UNIQUE (realm, login): the same login string can exist in
    // both realms, so the realm is part of the credential, not a hint. An external
    // login offered at the staff door simply finds no row.
    const { rows } = await pool.query<{
      id: string
      realm: Realm
      status: string
      password_hash: string | null
      failed_login_count: number
      locked_until: Date | null
    }>(
      'SELECT id, realm, status, password_hash, failed_login_count, locked_until ' +
        'FROM user_account WHERE realm = $1 AND login = $2',
      [input.realm, input.login],
    )
    const account = rows[0]
    if (!account) {
      await writeAuthAudit({
        actorId: null,
        realm: input.realm,
        action: 'login_failed',
        entityId: null,
        ip: meta.ip,
      })
      throw new InvalidCredentials()
    }

    // The lock binds the correct password too: it is checked BEFORE argon2, so a
    // locked account refuses every credential until locked_until passes (PD-27).
    if (account.locked_until && account.locked_until.getTime() > Date.now()) {
      throw new AccountLocked(account.locked_until)
    }

    const passwordOk = account.password_hash
      ? await verify(account.password_hash, input.password)
      : false
    if (!passwordOk) {
      const failedLoginCount = account.failed_login_count + 1
      const lockedUntil =
        failedLoginCount >= LOGIN_MAX_FAILURES
          ? new Date(Date.now() + LOGIN_LOCK_MINUTES * 60_000)
          : null
      await pool.query(
        'UPDATE user_account SET failed_login_count = $2, locked_until = $3 WHERE id = $1',
        [account.id, failedLoginCount, lockedUntil],
      )
      await writeAuthAudit({
        actorId: account.id,
        realm: account.realm,
        action: 'login_failed',
        entityId: account.id,
        ip: meta.ip,
      })
      if (lockedUntil) throw new AccountLocked(lockedUntil)
      throw new InvalidCredentials()
    }

    if (account.status !== 'active') {
      await writeAuthAudit({
        actorId: account.id,
        realm: account.realm,
        action: 'login_failed',
        entityId: account.id,
        ip: meta.ip,
      })
      if (account.status === 'suspended') throw new AccountSuspended()
      throw new InvalidCredentials()
    }

    // The counter reset, the session row and the audit event commit together
    // (AD-7): a login without its audit event is not a smaller problem.
    return inTransaction(async (tx) => {
      const id = ulid()
      const ttlHours = account.realm === 'external' ? EXTERNAL_SESSION_TTL_HOURS : SESSION_TTL_HOURS
      const createdAt = new Date()
      const expiresAt = new Date(createdAt.getTime() + ttlHours * 3_600_000)
      await tx.query(
        'UPDATE user_account ' +
          'SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1',
        [account.id],
      )
      await tx.query(
        'INSERT INTO session (id, user_account_id, realm, created_at, expires_at, ip, user_agent) ' +
          'VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [id, account.id, account.realm, createdAt, expiresAt, meta.ip ?? null, meta.userAgent ?? null],
      )
      await tx.query(
        AUTH_AUDIT_SQL,
        authAuditParams({
          actorId: account.id,
          realm: account.realm,
          action: 'login',
          entityId: account.id,
          ip: meta.ip,
        }),
      )
      return { id, userAccountId: account.id, realm: account.realm, expiresAt: expiresAt.toISOString() }
    })
  }

  async logout(sessionId: string): Promise<void> {
    // Revokes the row rather than deleting it: the row is the truth, so the
    // logout takes effect now rather than when the cookie would have expired.
    const { rows } = await appPool().query<{ user_account_id: string; realm: Realm }>(
      `UPDATE session
          SET revoked_at = now(), revoked_reason = 'logout'
        WHERE id = $1 AND revoked_at IS NULL
        RETURNING user_account_id, realm`,
      [sessionId],
    )
    const session = rows[0]
    if (session) {
      await writeAuthAudit({
        actorId: session.user_account_id,
        realm: session.realm,
        action: 'logout',
        entityId: session.user_account_id,
      })
    }
  }

  async me(sessionId: string): Promise<MeResponse> {
    const session = await loadLiveSession(sessionId)
    const ctx = await contextFromSession(session, today())
    await appPool().query('UPDATE session SET last_seen_at = now() WHERE id = $1', [sessionId])
    return {
      user: { id: session.userAccountId, login: session.login, display_name: session.displayName },
      realm: session.realm,
      roles: [...ctx.principal.roles],
      role_names_ar: [...ctx.roleNamesAr],
      permissions: [...ctx.principal.permissions],
      scopes: ctx.scopes.map((s) => ({ kind: s.kind, ref: s.ref })),
      field_visibility: ctx.fieldVisibility ?? {},
    }
  }

  can(principal: Principal, permission: string): boolean {
    // PRD §7.3: the realm check runs BEFORE the grant check, inside can() itself.
    // A Principal is data assembled per request; if the gate lived only in the
    // assembly, one future code path that forgets to filter by realm would hand
    // a portal login the payroll surface. Membership is exact, never a prefix:
    // holding `rules.rule.create` says nothing about `rules.rule_set.activate`.
    if (permissionRealm(permission) !== principal.realm) return false
    return principal.permissions.includes(permission)
  }
}

// ------------------------------------------------------------------ factories
export function createAuthService(): AuthService {
  return new PgAuthService()
}

/** Builds the per-request scope context from the dated data_scope rows. */
export async function buildScopeContext(sessionId: string, asOf: string): Promise<ScopeContext> {
  return contextFromSession(await loadLiveSession(sessionId), asOf)
}

/** Builds the same dated grant and field-visibility context without requiring a session row (Phase 8, R-17). */
export async function buildScopeContextForUser(userAccountId: string, asOf: string): Promise<ScopeContext> {
  const { rows } = await appPool().query<{
    id: string
    realm: Realm
    legal_entity_id: string
    login: string
    display_name: string
    status: string
  }>(
    `SELECT id, realm, legal_entity_id, login, display_name, status
       FROM user_account
      WHERE id = $1`,
    [userAccountId],
  )
  const account = rows[0]
  if (!account) throw new SessionInvalid()
  if (account.status !== 'active') {
    if (account.status === 'suspended') throw new AccountSuspended()
    throw new SessionInvalid()
  }
  return contextFromSession({
    id: '',
    userAccountId: account.id,
    realm: account.realm,
    legalEntityId: account.legal_entity_id,
    login: account.login,
    displayName: account.display_name,
  }, asOf)
}

/**
 * One active `delegation` row TO a principal, as of a date (phase-6 spec §2.8;
 * PD-450 — phase 1 already ships `delegation` CRUD, P6-T06 owes the guard
 * consulting it). `stationId` is `null` for a delegation scoped to a
 * `scope_ref` with no single station (`delegation.station_id`, 0105/0601 — a
 * plain column until this phase's `approval_station` exists to reference).
 *
 * `PermissionGuard` (untouched by this task — P6-T06's own file) resolves the
 * actor's own grants, THEN the active delegations TO the actor: a delegated
 * permission is valid only inside `scopeRef`/`stationId` (spec §2.8's own
 * wording). `resolveActiveDelegations` is the seam that lookup runs through.
 */
export type DelegationResolution = {
  delegationId: string
  fromUserId: string
  scopeRef: string
  stationId: string | null
}

export { resolveActiveDelegations } from './delegation-resolution.factories.js'

/**
 * `{userAccountId} ∪ {fromUserId of every live delegation TO userAccountId}` —
 * see `delegation-resolution.ts`'s own header. Exported here (rather than only
 * from that file) so `money/disbursement/instruction.service.ts` and `money/
 * payroll/close/periods.service.ts` reach it the same way every other
 * `kernel/iam` consumer does — `import { effectiveIdentities } from
 * '../../kernel/iam/index.js'` (the kernel arrow money → kernel is allowed).
 */
export { effectiveIdentities } from './delegation-resolution.js'

/**
 * P6-T09 ADDITIVE: "every ACTIVE `project_manager` scoped to `clientId`" — the matrix's own
 * comment on `iam.external.*` names this as "the commercial owner", and spec §2.6's
 * client-side aging notifies exactly this set (`runClientAging`,
 * `surfaces/workflow/escalation.job.ts`). Re-exported here rather than a second query so the
 * escalation job reaches the SAME definition `external.service.ts`'s own lapse/cascade jobs
 * already use (`external.service.ts`'s own doc comment on `commercialOwnersOf`) — the kernel
 * arrow surfaces/workflow → kernel is the same one `effectiveIdentities` above documents for
 * money.
 */
export { commercialOwnersOf } from './external.service.js'
export { requireReason } from './external.service.js'
