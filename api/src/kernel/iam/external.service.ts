import { createHash, randomBytes } from 'node:crypto'
import { hash as argon2Hash } from 'argon2'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type AcceptInvitationInput,
  type ExternalRepRow,
  type InviteUserInput,
  type OffboardUserInput,
  type ReverifyUserInput,
  type UserRow,
} from '@tajwal/contracts'
import { createAuditWriter, type AuditAction } from '../audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx, withTransaction, type Tx } from '../../platform/db/tx.js'
import { toBusinessDate, type BusinessDate } from '../../platform/time.js'
import type { Principal, Realm } from './index.js'
import type {
  Clock,
  ContractExpiryCascade,
  ExternalUserService,
  InvitationIssued,
  JobDeps,
} from './phase1.js'

/**
 * The §5.8 client-rep lifecycle — invite → accept → reverify → lapse → offboard —
 * and the commercial-contract cascade. `phase1.ts` declares the interface and says
 * WHY at length; this file is its body, and re-exports through
 * `createExternalUserService` there.
 *
 * Two rules shape every function here.
 *
 * **Silence deactivates.** Only `accept()` and `reverify()` push `reverify_due_at`
 * forward, and each records who confirmed. Nothing else in this file may.
 *
 * **The clock is a parameter.** `new Date()` appears nowhere below: the lapse job's
 * whole behaviour is "what does the estate look like on a later day", and a body that
 * reads the wall clock cannot be asked that question without waiting ninety days —
 * which in practice means the lapse is never tested and ships broken. Every business
 * DATE still goes through `platform/time.ts` (`toBusinessDate`), so the Asia/Amman
 * conversion happens in exactly one place (CONVENTIONS §3).
 */

/** Spec §2.5: the invitation link is good for 72 hours and then it is not. */
const INVITATION_TTL_HOURS = 72

/** `commercial_contract.external_reverify_days`' own DEFAULT, and §5.8's cadence. */
const DEFAULT_REVERIFY_DAYS = 90

/** «انتهاء مدة إعادة التحقق» — spec §2.5's `reason` on the lapse event. */
export const REVERIFY_LAPSE_REASON = 'انتهاء مدة إعادة التحقق'

// ------------------------------------------------------------------ refusals

/**
 * The realm law, as a refusal rather than as a CHECK. 0105's header explains why it
 * cannot be a constraint (phase 0 seeded U-171 «ممثل العميل» before `client` existed);
 * `inviteUserSchema` says the same thing at the edge, and this says it to every
 * internal caller — a seed, a job, a future admin script — that never sees the schema.
 */
export class RealmLawViolated extends DomainError {
  constructor(realm: Realm) {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr:
        realm === 'external'
          ? 'الحساب الخارجي يتبع عميلاً: الحقل client_id مطلوب'
          : 'حساب الموظفين غير مرتبط بعميل واحد: الحقل client_id غير مقبول',
      messageEn:
        realm === 'external'
          ? 'an external account belongs to a client: client_id is required'
          : 'a staff account is not scoped to one client: client_id is not accepted',
      details: { fields: [{ path: 'client_id', code: 'custom' }] },
    })
  }
}

/**
 * 401 on the accept-invitation path. The token IS the authentication there — the
 * account has no password until the call that spends it — so a body that accepts any
 * string accepts anybody. Deliberately says nothing about which half failed.
 */
export class InvalidInvitation extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.InvalidCredentials,
      status: 401,
      messageAr: 'رابط الدعوة غير صالح أو منتهي الصلاحية',
      messageEn: 'the invitation token is unknown, already spent, or expired',
    })
  }
}

/** 422 (PD-44): a sensitive action attempted without a reason. Whitespace is not one. */
export class ReasonRequired extends DomainError {
  constructor(what: string) {
    super({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: `السبب مطلوب لإجراء حساس: ${what}`,
      messageEn: `reason is required for the sensitive action ${what} — nothing was recorded`,
      details: { action: what },
    })
  }
}

/** 403. The session is valid and this principal may not do this (never a 401). */
export class NotAllowedHere extends DomainError {
  constructor(messageAr: string, messageEn: string, details: Record<string, unknown> = {}) {
    super({ code: DOMAIN_ERROR_CODES.PermissionDenied, status: 403, messageAr, messageEn, details })
  }
}

/**
 * `reasonText` is min 3 at the edge; this is the same floor for every internal caller.
 * «مطلوب» has to mean more than a non-empty string or the field fills with a space —
 * `external_user_link_offboarding_has_reason` says the same thing from underneath, and
 * a NOT NULL check is satisfied by exactly the input this refuses.
 */
export function requireReason(reason: string | null | undefined, what: string): string {
  const trimmed = (reason ?? '').trim()
  if (trimmed.length < 3) throw new ReasonRequired(what)
  return trimmed
}

/** The realm law of spec §2.5, in the one place `phase1.ts` promises it lives. */
export function assertRealmLaw(input: Pick<InviteUserInput, 'realm' | 'client_id'>): void {
  const clientId = input.client_id ?? null
  if (input.realm === 'external' && clientId === null) throw new RealmLawViolated('external')
  if (input.realm === 'staff' && clientId !== null) throw new RealmLawViolated('staff')
}

// ------------------------------------------------------------------ plumbing

/**
 * Only the HASH is stored. An invitation table that holds live tokens is a table whose
 * backup grants access; the token itself is returned once, to be emailed, and is read
 * back by nothing.
 */
export function invitationTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newInvitationToken(): string {
  return randomBytes(32).toString('hex')
}

/** A `timestamptz` on the wire: ISO 8601 with an offset (`Z` is one). */
export function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null
}

export function isoRequired(value: Date, what: string): string {
  const at = iso(value)
  if (at === null) throw new Error(`${what} is null where the schema requires a timestamp`)
  return at
}

/**
 * Whole days between two business dates. Both operands have already been through
 * `toBusinessDate`, so the Asia/Amman conversion happened in `platform/time.ts` and
 * this is plain calendar arithmetic on two `yyyy-MM-dd` days at UTC midnight —
 * never a second timezone, and never a duration in money's sense.
 */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  const day = 86_400_000
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / day)
}

type AuditInput = {
  actorId: string
  actorRole?: string | null
  realm?: Realm | null
  entityType: string
  entityId: string
  action: AuditAction
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  reason?: string | null
  ip?: string | null
}

/**
 * The audit event, in the caller's ambient transaction (AD-7). `createAuditWriter()`
 * joins the transaction `withTransaction` put in AsyncLocalStorage, so the row and its
 * event commit or roll back together — a suspension without its audit event is not a
 * smaller problem, it is a suspension nobody can account for.
 */
export async function writeAudit(event: AuditInput): Promise<void> {
  await createAuditWriter().write({
    actorId: event.actorId,
    actorRole: event.actorRole ?? null,
    realm: event.realm ?? null,
    entityType: event.entityType,
    entityId: event.entityId,
    action: event.action,
    before: event.before ?? null,
    after: event.after ?? null,
    reason: event.reason ?? null,
    reasonCodeId: null,
    ip: event.ip ?? null,
    station: null,
    requestId: null,
  })
}

/**
 * Revokes every live session of an account, in the caller's transaction (PD-3): the
 * session ROW is the truth, so a deactivation takes effect now rather than when a
 * cookie would have expired. A deactivation that waits for a cookie is a deactivation
 * that does not take effect on the day somebody is walked off a site.
 */
export async function revokeSessionsOf(tx: Tx, userAccountId: string, why: string): Promise<void> {
  await tx.query(
    `UPDATE session SET revoked_at = now(), revoked_reason = $2
      WHERE user_account_id = $1 AND revoked_at IS NULL`,
    [userAccountId, why],
  )
}

/**
 * Moves one account to `suspended`, revokes its sessions and records why — the single
 * body behind BOTH ways an external account stops being usable without a person
 * deciding it: the re-verification lapse and the commercial-contract cascade. One
 * implementation, so the two can never disagree about what "suspended" leaves behind.
 */
export async function suspendAccount(
  tx: Tx,
  args: { userAccountId: string; by: string; reason: string; after?: Record<string, unknown> },
): Promise<void> {
  await tx.query("UPDATE user_account SET status = 'suspended' WHERE id = $1", [
    args.userAccountId,
  ])
  await revokeSessionsOf(tx, args.userAccountId, args.reason)
  await writeAudit({
    actorId: args.by,
    realm: 'staff',
    entityType: 'user_account',
    entityId: args.userAccountId,
    action: 'suspend',
    after: { status: 'suspended', ...args.after },
    reason: args.reason,
  })
}

// ------------------------------------------------------------ the reps tab row

const REP_COLUMNS = `l.user_account_id, l.client_id, c.name_ar AS client_name_ar,
       ua.login, ua.display_name, ua.status, l.contact_email, l.sponsor_contact,
       l.verified_at, l.reverify_due_at, l.reverify_interval_days, l.invited_by,
       l.invited_at, ua.invitation_expires_at, l.offboarded_at, l.offboarded_reason`

const REP_FROM = `FROM external_user_link l
       JOIN user_account ua ON ua.id = l.user_account_id
       JOIN client c ON c.id = l.client_id`

type RepDbRow = {
  user_account_id: string
  client_id: string
  client_name_ar: string
  login: string
  display_name: string
  status: ExternalRepRow['status']
  contact_email: string
  sponsor_contact: string | null
  verified_at: Date | null
  reverify_due_at: Date | null
  reverify_interval_days: number
  invited_by: string
  invited_at: Date
  invitation_expires_at: Date | null
  offboarded_at: Date | null
  offboarded_reason: string | null
}

/**
 * `days_to_due` is computed HERE, from the injected clock, in Asia/Amman (INV-9): a
 * browser in another timezone must not be what decides whether an account lapsed
 * today, because the job that acts on it counts in Amman and a KPI that disagrees with
 * it is a KPI nobody trusts twice.
 */
function mapRep(row: RepDbRow, asOf: BusinessDate): ExternalRepRow {
  return {
    user_account_id: row.user_account_id,
    client_id: row.client_id,
    client_name_ar: row.client_name_ar,
    login: row.login,
    display_name: row.display_name,
    status: row.status,
    contact_email: row.contact_email,
    sponsor_contact: row.sponsor_contact,
    verified_at: iso(row.verified_at),
    reverify_due_at: iso(row.reverify_due_at),
    reverify_interval_days: row.reverify_interval_days,
    days_to_due:
      row.reverify_due_at === null ? null : daysBetween(asOf, toBusinessDate(row.reverify_due_at)),
    invited_by: row.invited_by,
    invited_at: isoRequired(row.invited_at, 'external_user_link.invited_at'),
    invitation_expires_at: iso(row.invitation_expires_at),
    offboarded_at: iso(row.offboarded_at),
    offboarded_reason: row.offboarded_reason,
  }
}

// ------------------------------------------------------------------ the service

class PgExternalUserService implements ExternalUserService {
  constructor(private readonly clock: Clock) {}

  private asOf(): BusinessDate {
    return toBusinessDate(this.clock.now())
  }

  /** The A-18 row as it stands NOW — read after the write has committed, never inside it. */
  private async repRow(userAccountId: string): Promise<ExternalRepRow> {
    const { rows } = await appPool().query<RepDbRow>(
      `SELECT ${REP_COLUMNS} ${REP_FROM} WHERE l.user_account_id = $1`,
      [userAccountId],
    )
    const row = rows[0]
    if (!row) throw new Error(`external_user_link ${userAccountId} does not exist`)
    return mapRep(row, this.asOf())
  }

  async list(filter: {
    clientId?: string
  }): Promise<{ rows: ExternalRepRow[]; total_row_count: number }> {
    const values: unknown[] = []
    let where = ''
    if (filter.clientId) {
      values.push(filter.clientId)
      where = `WHERE l.client_id = $${values.length}`
    }
    const pool = appPool()
    // `total_row_count` spans the whole filtered set (INV-9); the count is a separate
    // query over the same predicate rather than the length of whatever came back.
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query<{ count: string }>(`SELECT count(*)::text AS count ${REP_FROM} ${where}`, values),
      pool.query<RepDbRow>(
        `SELECT ${REP_COLUMNS} ${REP_FROM} ${where} ORDER BY l.invited_at DESC, ua.login`,
        values,
      ),
    ])
    const asOf = this.asOf()
    return {
      rows: rows.map((row) => mapRep(row, asOf)),
      total_row_count: Number(countRows[0]?.count ?? '0'),
    }
  }

  /**
   * The cadence is COPIED at invitation time, not read live: the audit question is
   * always "what was the rule when this person was verified", never "what is the rule
   * now", so shortening a contract's cadence later cannot retroactively suspend reps
   * verified under the old one.
   */
  private async cadenceFor(clientId: string, tx: Tx): Promise<number> {
    const asOf = this.asOf()
    const { rows } = await tx.query<{ external_reverify_days: number }>(
      `SELECT external_reverify_days
         FROM commercial_contract
        WHERE client_id = $1
          AND status <> 'ended'
          AND valid_from <= $2::date
          AND (valid_to IS NULL OR $2::date < valid_to)
        ORDER BY valid_from DESC, id
        LIMIT 1`,
      [clientId, asOf],
    )
    if (rows[0]) return rows[0].external_reverify_days
    // No LIVE contract: a rep may legitimately be invited under a contract that starts
    // next month. Fall back to the client's most recent contract, and only then to the
    // column's own default — never to nothing, because a link with no cadence is an
    // account with no clock, which is the hole this whole file exists to close.
    const { rows: latest } = await tx.query<{ external_reverify_days: number }>(
      `SELECT external_reverify_days FROM commercial_contract
        WHERE client_id = $1 ORDER BY valid_from DESC, id LIMIT 1`,
      [clientId],
    )
    return latest[0]?.external_reverify_days ?? DEFAULT_REVERIFY_DAYS
  }

  async invite(input: InviteUserInput, by: string): Promise<InvitationIssued> {
    assertRealmLaw(input)
    const clientId = input.client_id
    if (clientId === null || clientId === undefined) throw new RealmLawViolated('external')

    const token = newInvitationToken()
    const now = this.clock.now()
    const asOf = this.asOf()

    const issued = await withTransaction(async (tx) => {
      const cadence = await this.cadenceFor(clientId, tx)
      const id = ulid()
      const { rows } = await tx.query<{ invitation_expires_at: Date }>(
        `INSERT INTO user_account
           (id, realm, login, display_name, client_id, status, password_hash,
            invitation_token_hash, invitation_expires_at, created_by)
         VALUES ($1, 'external', $2, $3, $4, 'invited', NULL, $5,
                 $6::timestamptz + make_interval(hours => $7::int), $8)
         RETURNING invitation_expires_at`,
        [
          id,
          input.login,
          input.display_name,
          clientId,
          invitationTokenHash(token),
          now,
          INVITATION_TTL_HOURS,
          by,
        ],
      )
      // An invited rep has an invitation, not yet a clock: `verified_at` and
      // `reverify_due_at` stay NULL until somebody accepts, which is also what
      // `external_user_link_verified_has_due_date` says from the database.
      await tx.query(
        `INSERT INTO external_user_link
           (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
            reverify_due_at, reverify_interval_days, invited_by, invited_at)
         VALUES ($1, $2, $3, NULL, NULL, NULL, $4, $5, $6::timestamptz)`,
        [id, clientId, input.contact_email, cadence, by, now],
      )
      await grantRolesAndScopes(tx, {
        userAccountId: id,
        roles: input.roles,
        scopes: input.scopes,
        by,
        validFrom: asOf,
        // An external identity with no data scope is one whose queries resolve to
        // nothing in particular (`scoped()` fails closed), so the client the account
        // BELONGS to is guaranteed to be among its scopes — spec §2.5: "an external
        // rep's ScopeContext resolves to {client: X}".
        ensureClientScope: clientId,
      })
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'user_account',
        entityId: id,
        action: 'create',
        after: { status: 'invited', realm: 'external', client_id: clientId, login: input.login },
      })
      const row = rows[0]
      if (!row) throw new Error(`user_account ${id} was not inserted`)
      return {
        id,
        expiresAt: isoRequired(row.invitation_expires_at, 'user_account.invitation_expires_at'),
      }
    })

    // The token is handed back ONCE, to be emailed by the caller; only its hash was
    // stored. Nothing may log this value and nothing reads it back.
    return { user: await loadUserRow(issued.id, by), token, expiresAt: issued.expiresAt }
  }

  async accept(userAccountId: string, input: AcceptInvitationInput): Promise<ExternalRepRow> {
    const now = this.clock.now()
    await withTransaction(async (tx) => {
      await spendInvitation(tx, userAccountId, input, now)
      // This is where the clock starts: the interval is the contract's cadence as
      // copied at invitation time, and `make_interval` counts it on the row itself so
      // no caller can pass a different number of days than the link records.
      await tx.query(
        `UPDATE external_user_link
            SET verified_at = $2::timestamptz,
                reverify_due_at = $2::timestamptz + make_interval(days => reverify_interval_days)
          WHERE user_account_id = $1`,
        [userAccountId, now],
      )
      await writeAudit({
        actorId: userAccountId,
        realm: 'external',
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'update',
        after: { status: 'active', verified_at: isoRequired(now, 'verified_at') },
      })
    })
    return this.repRow(userAccountId)
  }

  async reverify(
    userAccountId: string,
    input: ReverifyUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow> {
    // An account that can extend its own life has no clock on it at all.
    if (actor.userAccountId === userAccountId) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.SelfGrant,
        status: 409,
        messageAr: 'لا يجوز للمستخدم إعادة التحقق من حسابه بنفسه',
        messageEn: 'a user may not re-verify their own account',
        details: { user_account_id: userAccountId },
      })
    }
    // The authority is a realm question before it is a role question (PRD §7.3): the
    // sponsor confirms to Tajwal, and Tajwal records it. An external principal —
    // anybody's — never advances somebody else's clock.
    if (actor.realm !== 'staff') {
      throw new NotAllowedHere(
        'إعادة التحقق من حساب خارجي تتم من طرف تجوال',
        're-verification is performed by Tajwal, not from the external realm',
        { realm: actor.realm },
      )
    }

    const now = this.clock.now()
    await withTransaction(async (tx) => {
      const { rows } = await tx.query<{ reverify_due_at: Date | null; sponsor_contact: string | null }>(
        `SELECT reverify_due_at, sponsor_contact FROM external_user_link
          WHERE user_account_id = $1 FOR UPDATE`,
        [userAccountId],
      )
      const before = rows[0]
      if (!before) throw new Error(`external_user_link ${userAccountId} does not exist`)

      // Advanced from NOW, by the interval — not from the old due date, which would
      // let a late confirmation quietly buy back the days nobody was watching.
      await tx.query(
        `UPDATE external_user_link
            SET verified_at = $2::timestamptz,
                reverify_due_at = $2::timestamptz + make_interval(days => reverify_interval_days),
                sponsor_contact = COALESCE($3, sponsor_contact)
          WHERE user_account_id = $1`,
        [userAccountId, now, input.sponsor_contact],
      )
      // No `reason`, deliberately (see `phase1.ts`): who confirmed and when is the fact
      // anyone will actually ask for, and that is this event.
      await writeAudit({
        actorId: actor.userAccountId,
        actorRole: actor.roles[0] ?? null,
        realm: actor.realm,
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'update',
        before: { reverify_due_at: iso(before.reverify_due_at) },
        after: { verified_at: isoRequired(now, 'verified_at') },
      })
    })
    return this.repRow(userAccountId)
  }

  async offboard(
    userAccountId: string,
    input: OffboardUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow> {
    const reason = requireReason(input.reason, 'iam.external.offboard')
    const now = this.clock.now()

    await withTransaction(async (tx) => {
      const { rows } = await tx.query<{ client_id: string; offboarded_at: Date | null }>(
        'SELECT client_id, offboarded_at FROM external_user_link WHERE user_account_id = $1 FOR UPDATE',
        [userAccountId],
      )
      const link = rows[0]
      if (!link) throw new Error(`external_user_link ${userAccountId} does not exist`)
      await assertMayOffboard(tx, actor, link.client_id)

      await tx.query(
        `UPDATE external_user_link
            SET offboarded_at = $2::timestamptz, offboarded_reason = $3, offboarded_by = $4
          WHERE user_account_id = $1`,
        [userAccountId, now, reason, actor.userAccountId],
      )
      // Archival, not deletion (INV-10): the row stays and its holder is refused entry.
      // The three `deactivated_*` columns are set together because
      // `user_account_deactivation_is_reasoned` demands them together — the service
      // says what the schema says rather than leaving the CHECK to catch it.
      await tx.query(
        `UPDATE user_account
            SET status = 'deactivated', deactivated_at = $2::timestamptz,
                deactivated_by = $3, deactivation_reason = $4
          WHERE id = $1`,
        [userAccountId, now, actor.userAccountId, reason],
      )
      await revokeSessionsOf(tx, userAccountId, reason)
      await writeAudit({
        actorId: actor.userAccountId,
        actorRole: actor.roles[0] ?? null,
        realm: actor.realm,
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'deactivate',
        after: { status: 'deactivated', offboarded_at: isoRequired(now, 'offboarded_at') },
        reason,
      })
    })
    return this.repRow(userAccountId)
  }

  async cascadeContractExpiry(
    tx: Tx,
    commercialContractId: string,
    by: string,
  ): Promise<ContractExpiryCascade> {
    // `tx` is the first parameter because spec §2.5 says the suspension happens "in the
    // same transaction as the status change". That guarantee is only real if the audit
    // write joins the SAME transaction, which it does through AsyncLocalStorage — so a
    // caller that hands over a client it is not itself running inside is refused here
    // rather than committing a suspension its own rollback cannot undo.
    if (currentTx() !== tx) {
      throw new Error(
        'cascadeContractExpiry must be called inside withTransaction() with that same client: ' +
          'the suspensions and the contract status change commit together or not at all',
      )
    }

    const { rows: contracts } = await tx.query<{ client_id: string; code: string }>(
      'SELECT client_id, code FROM commercial_contract WHERE id = $1',
      [commercialContractId],
    )
    const contract = contracts[0]
    if (!contract) throw new Error(`commercial_contract ${commercialContractId} does not exist`)

    // "Only reps whose LAST live contract with that client this was." A client renewing
    // one of two contracts would otherwise lose its approvers on every renewal
    // boundary, which is how a control gets switched off for being annoying.
    const { rows: stillLive } = await tx.query<{ id: string }>(
      `SELECT id FROM commercial_contract
        WHERE client_id = $1 AND id <> $2 AND status <> 'ended'
          AND (valid_to IS NULL OR valid_to > $3::date)
        LIMIT 1`,
      [contract.client_id, commercialContractId, this.asOf()],
    )
    if (stillLive.length > 0) {
      return { commercialContractId, clientId: contract.client_id, suspended: [] }
    }

    const { rows: accounts } = await tx.query<{ id: string }>(
      `SELECT ua.id
         FROM external_user_link l
         JOIN user_account ua ON ua.id = l.user_account_id
        WHERE l.client_id = $1 AND ua.status = 'active' AND l.offboarded_at IS NULL
        ORDER BY ua.id`,
      [contract.client_id],
    )

    const reason = `انتهاء العقد التجاري ${contract.code}`
    const suspended: string[] = []
    for (const account of accounts) {
      await suspendAccount(tx, {
        userAccountId: account.id,
        by,
        reason,
        after: {
          commercial_contract_id: commercialContractId,
          commercial_contract_code: contract.code,
        },
      })
      suspended.push(account.id)
    }
    return { commercialContractId, clientId: contract.client_id, suspended }
  }
}

// ---------------------------------------------------------------- shared writes

/**
 * The dated grants an invitation carries. Grants are DATED because a grant EXPIRES; it
 * is not revoked by somebody remembering to revoke it (0005_iam.sql's opening note),
 * so even the first grant of an account's life gets a `valid_from` rather than a flag.
 */
export async function grantRolesAndScopes(
  tx: Tx,
  args: {
    userAccountId: string
    roles: readonly string[]
    scopes: ReadonlyArray<{ scope_kind: string; scope_ref: string }>
    by: string
    validFrom: BusinessDate
    ensureClientScope?: string
  },
): Promise<void> {
  for (const roleId of args.roles) {
    await tx.query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
       VALUES ($1, $2, $3, $4, $5::date)`,
      [ulid(), args.userAccountId, roleId, args.by, args.validFrom],
    )
  }

  const scopes = args.scopes.map((scope) => ({ kind: scope.scope_kind, ref: scope.scope_ref }))
  if (
    args.ensureClientScope !== undefined &&
    !scopes.some((s) => s.kind === 'client' && s.ref === args.ensureClientScope)
  ) {
    scopes.push({ kind: 'client', ref: args.ensureClientScope })
  }

  for (const scope of scopes) {
    await tx.query(
      `INSERT INTO data_scope
         (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, $3, $4, $5, $6::date)`,
      [ulid(), args.userAccountId, scope.kind, scope.ref, args.by, args.validFrom],
    )
  }
}

/**
 * Spends the one-time token: the same mechanism for BOTH realms, because 0107 moved the
 * columns onto `user_account` where `status = 'invited'` and a null password hash
 * already live (PD-37). Every check runs before any write, so a refused attempt leaves
 * the account exactly as `invited` as it was.
 */
export async function spendInvitation(
  tx: Tx,
  userAccountId: string,
  input: AcceptInvitationInput,
  now?: Date,
): Promise<void> {
  // `now` is the injected clock where there is one (the external lifecycle) and the
  // DATABASE's clock where there is not (a staff invitation) — never `new Date()` in
  // between, which is the reading no test can move.
  const { rows } = await tx.query<{
    status: string
    invitation_token_hash: string | null
    expired: boolean
  }>(
    `SELECT status, invitation_token_hash,
            (invitation_expires_at IS NOT NULL
             AND invitation_expires_at <= COALESCE($2::timestamptz, now())) AS expired
       FROM user_account WHERE id = $1 FOR UPDATE`,
    [userAccountId, now ?? null],
  )
  const account = rows[0]
  if (!account) throw new InvalidInvitation()
  if (account.status !== 'invited') throw new InvalidInvitation()
  if (account.invitation_token_hash === null) throw new InvalidInvitation()
  if (account.invitation_token_hash !== invitationTokenHash(input.token)) {
    throw new InvalidInvitation()
  }
  if (account.expired) throw new InvalidInvitation()

  await tx.query(
    `UPDATE user_account
        SET password_hash = $2, status = 'active',
            invitation_token_hash = NULL, invitation_expires_at = NULL,
            failed_login_count = 0, locked_until = NULL
      WHERE id = $1`,
    [userAccountId, await argon2Hash(input.password)],
  )
}

/**
 * Who may offboard. Tajwal always may — the endpoint's own permission decides which
 * staff role. The CLIENT's own delegated admin may too, and only for their own client:
 * waiting for Tajwal to notice that somebody left the client is the exact failure §5.8
 * exists to prevent, and PRD §8.5 frames this surface as the one deciding whether a
 * client rep can reach another client's data.
 */
async function assertMayOffboard(tx: Tx, actor: Principal, clientId: string): Promise<void> {
  if (actor.realm === 'staff') return
  const { rows } = await tx.query<{ client_id: string | null }>(
    'SELECT client_id FROM user_account WHERE id = $1',
    [actor.userAccountId],
  )
  if (rows[0]?.client_id === clientId) return
  throw new NotAllowedHere(
    'لا يجوز لممثل عميل إنهاء حساب يتبع عميلاً آخر',
    "an external principal may only offboard accounts of their own client",
    { client_id: clientId },
  )
}

// --------------------------------------------------------------- the user row

/**
 * `UserRow` as A-13 reads it back, with its dated grants and scopes. Lives here rather
 * than in `users.admin.service.ts` because `invite()` returns one from BOTH realms and a
 * second copy of this join is a second answer to "what is a user".
 *
 * Carries no `password_hash`, `failed_login_count` or `locked_until` (PD-27): those are
 * login-protocol internals, and a directory is not the place to publish who is locked
 * out.
 */
export async function loadUserRow(
  userAccountId: string,
  viewerId: string,
): Promise<UserRow> {
  const rows = await loadUserRows({ ids: [userAccountId] }, viewerId)
  const row = rows[0]
  if (!row) throw new Error(`user_account ${userAccountId} does not exist`)
  return row
}

type UserDbRow = {
  id: string
  realm: Realm
  login: string
  display_name: string
  status: 'invited' | 'active' | 'suspended' | 'deactivated'
  legal_entity_id: string
  person_id: string | null
  client_id: string | null
  last_login_at: Date | null
  created_at: Date
}

type GrantDbRow = {
  user_account_id: string
  role_id: string
  code: string
  name_ar: string
  valid_from: string
  valid_to: string | null
}

type ScopeDbRow = {
  user_account_id: string
  scope_kind: 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'
  scope_ref: string
  valid_from: string
  valid_to: string | null
}

export async function loadUserRows(
  filter: { ids?: readonly string[]; realm?: string; status?: string },
  viewerId: string,
): Promise<UserRow[]> {
  const pool = appPool()
  const values: unknown[] = []
  const conditions: string[] = []
  if (filter.ids) {
    values.push([...filter.ids])
    conditions.push(`id = ANY($${values.length})`)
  }
  if (filter.realm) {
    values.push(filter.realm)
    conditions.push(`realm = $${values.length}`)
  }
  if (filter.status) {
    values.push(filter.status)
    conditions.push(`status = $${values.length}`)
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const { rows } = await pool.query<UserDbRow>(
    `SELECT id, realm, login, display_name, status, legal_entity_id, person_id, client_id,
            last_login_at, created_at
       FROM user_account ${where}
      ORDER BY created_at DESC, id`,
    values,
  )
  if (rows.length === 0) return []

  const ids = rows.map((row) => row.id)
  const [{ rows: grants }, { rows: scopes }] = await Promise.all([
    pool.query<GrantDbRow>(
      `SELECT ur.user_account_id, ur.role_id, r.code, r.name_ar,
              ur.valid_from::text AS valid_from, ur.valid_to::text AS valid_to
         FROM user_role ur JOIN role r ON r.id = ur.role_id
        WHERE ur.user_account_id = ANY($1)
        ORDER BY r.code, ur.valid_from`,
      [ids],
    ),
    pool.query<ScopeDbRow>(
      `SELECT user_account_id, scope_kind, scope_ref,
              valid_from::text AS valid_from, valid_to::text AS valid_to
         FROM data_scope
        WHERE user_account_id = ANY($1)
        ORDER BY scope_kind, scope_ref, valid_from`,
      [ids],
    ),
  ])

  return rows.map((row) => ({
    id: row.id,
    realm: row.realm,
    login: row.login,
    display_name: row.display_name,
    status: row.status,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    client_id: row.client_id,
    last_login_at: iso(row.last_login_at),
    created_at: isoRequired(row.created_at, 'user_account.created_at'),
    // The SERVER says which row is the caller's. A-13 renders it read-only from this;
    // the UI must not work it out by comparing ids, because a wrong guess either hides
    // a row an admin may edit or offers him a form the API will reject (409 SelfGrant).
    is_self: row.id === viewerId,
    roles: grants
      .filter((grant) => grant.user_account_id === row.id)
      .map((grant) => ({
        role_id: grant.role_id,
        code: grant.code,
        name_ar: grant.name_ar,
        valid_from: grant.valid_from,
        valid_to: grant.valid_to,
      })),
    scopes: scopes
      .filter((scope) => scope.user_account_id === row.id)
      .map((scope) => ({
        scope_kind: scope.scope_kind,
        scope_ref: scope.scope_ref,
        valid_from: scope.valid_from,
        valid_to: scope.valid_to,
      })),
  }))
}

// ------------------------------------------------------------------ factory

export function createExternalUserServiceImpl(deps: JobDeps): ExternalUserService {
  return new PgExternalUserService(deps.clock)
}
