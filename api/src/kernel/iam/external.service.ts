import { createHash, randomBytes } from 'node:crypto'
import { hash as argon2Hash } from 'argon2'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  IAM_SENSITIVE_ACTION_LABEL_AR,
  type AcceptInvitationInput,
  type ExternalRepRow,
  type ExternalUserListTotals,
  type InviteUserInput,
  type IamSensitiveAction,
  type NotificationKind,
  type NotificationSeverity,
  type OffboardUserInput,
  type ReverifyUserInput,
  type UserRow,
  type UserListTotals,
} from '@tajwal/contracts'
import { createAuditWriter, type AuditAction } from '../audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx, inTransaction, withTransaction, type Tx } from '../../platform/db/tx.js'
import { toBusinessDate, type BusinessDate } from '../../platform/time.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import { commercialContractLabelSql } from '../org/contract-label.js'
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

/**
 * 422: resending an invitation only means something before it has been accepted.
 * `status` is not `invited` — active, suspended or deactivated — so there is nothing
 * pending to reissue a link for.
 */
export class InvitationNotPending extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لا توجد دعوة قيد الانتظار لهذا الحساب',
      messageEn: 'this account has no pending invitation to resend',
    })
  }
}

/** 422 (PD-44): a sensitive action attempted without a reason. Whitespace is not one. */
export class ReasonRequired extends DomainError {
  constructor(what: IamSensitiveAction) {
    super({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: `السبب مطلوب لإجراء حساس: ${IAM_SENSITIVE_ACTION_LABEL_AR[what]}`,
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
export function requireReason(reason: string | null | undefined, what: IamSensitiveAction): string {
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
  await inTransaction(async (tx) => {
    // Administrative actors may manage an account in another entity. Resolve the
    // audited account on the same transaction that created or changed it.
    const { rows: subjects } = event.entityType === 'user_account'
      ? await tx.query<{ legal_entity_id: string }>(
          'SELECT legal_entity_id FROM user_account WHERE id = $1', [event.entityId],
        )
      : { rows: [] }
    if (event.entityType === 'user_account' && !subjects[0]) {
      throw new Error(`audited user_account ${event.entityId} does not exist`)
    }
    await createAuditWriter().write({
      actorId: event.actorId,
      legalEntityId: subjects[0]?.legal_entity_id,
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

// -------------------------------------------------------------- notifications
//
// `surfaces/workflow`'s `NotificationRouter` (P6-T08) is the eventual single writer for
// every kind in `NOTIFICATION_KINDS`; it is a CONCURRENT, still-`owedBy` lane while this
// file's own notifications land, so this is a small, direct writer instead — the same
// dedupe-then-insert shape PD-456 describes for the router itself, so swapping one for
// the other later is a body replacement, not a behaviour change.
//
// P6-T08: replace writeNotification()'s body with createNotificationRouter().notify()
// once that lane lands, and delete this comment block.

/**
 * A `notification` row plus its `notification_dedupe` guard, written together in the
 * caller's transaction. PD-456: the dedupe row is inserted FIRST and the whole write is
 * skipped on a `dedupe_key` conflict — the same account/day (or account/contract) never
 * gets a second row for the same fact, whether that is because a job re-ran on the same
 * `asOf` or because two call sites raced. Returns whether a row was actually written.
 */
export async function writeNotification(
  tx: Tx,
  args: {
    recipientUserId: string
    kind: NotificationKind
    severity: NotificationSeverity
    titleAr: string
    bodyAr: string
    entityType?: string | null
    entityId?: string | null
    link?: string | null
    dedupeKey: string
    sourceRef?: Record<string, unknown> | null
  },
): Promise<boolean> {
  const id = ulid()
  const { rowCount } = await tx.query(
    `INSERT INTO notification_dedupe (dedupe_key, notification_id, created_at)
     VALUES ($1, $2, now())
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [args.dedupeKey, id],
  )
  if (rowCount === 0) return false

  await tx.query(
    `INSERT INTO notification
       (id, recipient_user_id, kind, severity, title_ar, body_ar, entity_type, entity_id,
        link, dedupe_key, source_ref)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id,
      args.recipientUserId,
      args.kind,
      args.severity,
      args.titleAr,
      args.bodyAr,
      args.entityType ?? null,
      args.entityId ?? null,
      args.link ?? null,
      args.dedupeKey,
      args.sourceRef ? JSON.stringify(args.sourceRef) : null,
    ],
  )
  return true
}

/**
 * Every ACTIVE `project_manager` scoped to `clientId` — "the commercial owner" the
 * matrix's own comment on `iam.external.*` names, and the recipient §2.6's client-side
 * aging and this file's lapse/cascade notifications both address. Exported so the daily
 * lapse job (`platform/jobs/external-lifecycle.ts`) reads the SAME definition rather than
 * a second query that could silently drift from this one.
 */
export async function commercialOwnersOf(
  tx: Tx,
  clientId: string,
  asOf: BusinessDate,
): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT DISTINCT ua.id
       FROM user_role ur
       JOIN role r ON r.id = ur.role_id
       JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
       JOIN user_account ua ON ua.id = ur.user_account_id
      WHERE r.code = 'project_manager'
        AND ds.scope_kind = 'client' AND ds.scope_ref = $1
        AND ur.withdrawn_at IS NULL AND ur.valid_from <= $2::date
        AND (ur.valid_to IS NULL OR ur.valid_to > $2::date)
        AND ds.withdrawn_at IS NULL AND ds.valid_from <= $2::date
        AND (ds.valid_to IS NULL OR ds.valid_to > $2::date)
        AND ua.status = 'active'
        AND ua.is_system = false`,
    [clientId, asOf],
  )
  return rows.map((row) => row.id)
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
    page?: PageWindow
  }): Promise<{ rows: ExternalRepRow[]; total_row_count: number; totals: ExternalUserListTotals }> {
    const asOf = this.asOf()
    const values: unknown[] = [asOf]
    let where = ''
    if (filter.clientId) {
      values.push(filter.clientId)
      where = `l.client_id = $${values.length}`
    }
    const page = filter.page ?? { page: 1, limit: 50, offset: 0 }
    const result = await pagedList<ExternalRepRow, ExternalUserListTotals>(appPool(), {
      select: `${REP_COLUMNS}, (l.reverify_due_at::date - $1::date)::int AS days_to_due`,
      from: REP_FROM.replace(/^FROM\s+/, ''),
      where: where || undefined,
      values,
      orderBy: ['invited_at DESC', 'login ASC', 'user_account_id ASC'],
      aggregates: {
        active_count: "count(*) FILTER (WHERE status = 'active')::int",
        suspended_count: "count(*) FILTER (WHERE status = 'suspended')::int",
        invited_count: "count(*) FILTER (WHERE status = 'invited')::int",
        due_soon_count: 'count(*) FILTER (WHERE days_to_due BETWEEN 0 AND 30)::int',
      },
      mapRow: (row) => mapRep(row as unknown as RepDbRow, asOf),
      mapTotals: (row) => ({
        active_count: Number(row.active_count ?? 0),
        suspended_count: Number(row.suspended_count ?? 0),
        invited_count: Number(row.invited_count ?? 0),
        due_soon_count: Number(row.due_soon_count ?? 0),
      }),
      page,
    })
    return result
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

  /** Same "live on `asOf`" predicate `cadenceFor` resolves a cadence from — see `reverify()`. */
  private async hasLiveContract(clientId: string, tx: Tx): Promise<boolean> {
    const { rows } = await tx.query(
      `SELECT 1 FROM commercial_contract
        WHERE client_id = $1 AND status <> 'ended' AND valid_from <= $2::date
          AND (valid_to IS NULL OR $2::date < valid_to)
        LIMIT 1`,
      [clientId, this.asOf()],
    )
    return rows.length > 0
  }

  async invite(input: InviteUserInput, by: string): Promise<InvitationIssued> {
    assertRealmLaw(input)
    const clientId = input.client_id
    if (clientId === null || clientId === undefined) throw new RealmLawViolated('external')

    const token = newInvitationToken()
    const now = this.clock.now()
    const asOf = this.asOf()

    const issued = await withTransaction(async (tx) => {
      // The client's own external admin invites only ITS OWN client's reps (spec §2.9,
      // PD-454); Tajwal staff — the common case — is unrestricted. `by` is the actor's
      // `user_account.id` either way, so one lookup answers both "is this a staff actor"
      // and "which client is this external actor bound to" (see the function's own doc).
      await assertActorSharesClient(tx, by, clientId)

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
           (user_account_id, client_id, contact_email, sponsor_contact, sponsor_user_id,
            verified_at, reverify_due_at, reverify_interval_days, invited_by, invited_at)
         VALUES ($1, $2, $3, NULL, $4, NULL, NULL, $5, $6, $7::timestamptz)`,
        [id, clientId, input.contact_email, input.sponsor_user_id ?? null, cadence, by, now],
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
      // §2.9/§2.11: the sponsor is told a rep was invited on their say-so. No sponsor, no
      // notification — an invitation with no `sponsor_user_id` (0604: legal, 0105's seeded
      // U-171 predates the column) has nobody to tell.
      if (input.sponsor_user_id) {
        await writeNotification(tx, {
          recipientUserId: input.sponsor_user_id,
          kind: 'invitation',
          severity: 'info',
          titleAr: 'دعوة ممثل خارجي جديد',
          bodyAr: `تمت دعوة ${input.display_name} (${input.login}) كممثل خارجي جديد`,
          entityType: 'user_account',
          entityId: id,
          dedupeKey: `invitation:${id}:${input.sponsor_user_id}`,
        })
      }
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

  /**
   * The admin's only way to get a link back once the invite dialog has closed: the
   * plaintext was never stored (`invite()`'s own comment), so there is nothing to
   * redisplay — this mints a FRESH token instead and overwrites the one column that
   * holds it, which is also why the previous link stops working the moment this runs.
   * Same client-ownership gate as `invite`/`reverify`/`offboard` (`assertActorSharesClient`):
   * a client's own external admin may resend only its own reps' invitations.
   */
  async resendInvitation(userAccountId: string, by: string): Promise<InvitationIssued> {
    const token = newInvitationToken()

    const expiresAt = await withTransaction(async (tx) => {
      const { rows } = await tx.query<{ status: string; client_id: string | null }>(
        'SELECT status, client_id FROM user_account WHERE id = $1 FOR UPDATE',
        [userAccountId],
      )
      const account = rows[0]
      if (!account) throw new Error(`user_account ${userAccountId} does not exist`)
      if (account.client_id === null) {
        throw new Error(`user_account ${userAccountId} has no client_id`)
      }
      await assertActorSharesClient(tx, by, account.client_id)
      if (account.status !== 'invited') throw new InvitationNotPending()

      const { rows: updated } = await tx.query<{ invitation_expires_at: Date }>(
        `UPDATE user_account
            SET invitation_token_hash = $2,
                invitation_expires_at = now() + make_interval(hours => $3::int)
          WHERE id = $1
          RETURNING invitation_expires_at`,
        [userAccountId, invitationTokenHash(token), INVITATION_TTL_HOURS],
      )
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'update',
        after: { status: 'invited', realm: 'external' },
        reason: 'إعادة إرسال دعوة',
      })
      const row = updated[0]
      if (!row) throw new Error(`user_account ${userAccountId} was not updated`)
      return isoRequired(row.invitation_expires_at, 'user_account.invitation_expires_at')
    })

    return { user: await loadUserRow(userAccountId, by), token, expiresAt }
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

    const now = this.clock.now()
    await withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        reverify_due_at: Date | null
        sponsor_contact: string | null
        client_id: string
      }>(
        `SELECT reverify_due_at, sponsor_contact, client_id FROM external_user_link
          WHERE user_account_id = $1 FOR UPDATE`,
        [userAccountId],
      )
      const before = rows[0]
      if (!before) throw new Error(`external_user_link ${userAccountId} does not exist`)

      // The authority is a realm-AND-tenancy question (PRD §7.3, PD-450): Tajwal always
      // may; the client's own external principal may re-verify only a rep of ITS OWN
      // client (spec §2.9's "sponsor / commercial owner / external_client_admin").
      await assertActorSharesClient(tx, actor.userAccountId, before.client_id)

      // Silence deactivates; RE-VERIFYING is what undoes it — but only the LAPSE, never a
      // suspension the account is under for a DIFFERENT reason. The only such other
      // reason today is `cascadeContractExpiry` (the client's commercial contract
      // ended): re-verifying the PERSON does not revive a DEAD CONTRACT, and there is no
      // per-suspension-reason column to read back (`suspendAccount`'s `reason` goes to
      // `audit_event`, and a raw administrative status flip — as a support script might
      // do — writes no audit event at all, so that reason cannot be the general signal).
      // A LIVE `commercial_contract` on the client is the one durable fact that tells
      // them apart.
      const { rows: acctRows } = await tx.query<{ status: string }>(
        'SELECT status FROM user_account WHERE id = $1 FOR UPDATE',
        [userAccountId],
      )
      const wasSuspended = acctRows[0]?.status === 'suspended'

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

      if (wasSuspended && (await this.hasLiveContract(before.client_id, tx))) {
        await tx.query("UPDATE user_account SET status = 'active' WHERE id = $1", [
          userAccountId,
        ])
      }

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
    // The side is a fact about WHO is offboarding, so it follows the actor's realm: the
    // client's own delegated admin (external) offboards from the client side, Tajwal's
    // staff from Tajwal's. `side` on the wire is optional (see the schema's doc comment)
    // and, when stated, must agree with the realm — a staff actor claiming «client» is a
    // misfiled record, refused at the edge.
    const side: 'tajwal' | 'client' = actor.realm === 'external' ? 'client' : 'tajwal'
    if (input.side !== undefined && input.side !== side) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'جهة إنهاء الحساب لا تطابق نطاق المستخدم',
        messageEn: `side must be '${side}' for a ${actor.realm}-realm actor`,
        details: { fields: [{ path: 'side', code: 'custom' }] },
      })
    }
    const now = this.clock.now()
    const asOf = this.asOf()

    await withTransaction(async (tx) => {
      const { rows } = await tx.query<{ client_id: string; offboarded_at: Date | null }>(
        'SELECT client_id, offboarded_at FROM external_user_link WHERE user_account_id = $1 FOR UPDATE',
        [userAccountId],
      )
      const link = rows[0]
      if (!link) throw new Error(`external_user_link ${userAccountId} does not exist`)
      await assertActorSharesClient(tx, actor.userAccountId, link.client_id)

      await tx.query(
        `UPDATE external_user_link
            SET offboarded_at = $2::timestamptz, offboarded_reason = $3, offboarded_by = $4,
                offboarded_side = $5
          WHERE user_account_id = $1`,
        [userAccountId, now, reason, actor.userAccountId, side],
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

      // spec §2.9: offboarding ends every live delegation the account touches, either
      // direction — a delegation FROM an offboarded rep is cover nobody can still be
      // giving, and one TO an offboarded rep is cover nobody can still be receiving.
      // Archival like everything else here (INV-10): `revoked_at`/`revoked_by`/
      // `revoked_reason` are set and the row stays.
      await tx.query(
        `UPDATE delegation
            SET revoked_at = now(), revoked_by = $2, revoked_reason = 'offboarded'
          WHERE (from_user_id = $1 OR to_user_id = $1) AND revoked_at IS NULL`,
        [userAccountId, actor.userAccountId],
      )

      // A-13's withdrawal rule: keep the granted dates for a scope starting today or
      // later, because valid_from < valid_to forbids closing it to today. The timestamp
      // ends access NOW; scopes that started earlier also close their dated range.
      await tx.query(
        `UPDATE data_scope
            SET valid_to = CASE WHEN $2::date > valid_from THEN $2::date ELSE valid_to END,
                withdrawn_at = now()
          WHERE user_account_id = $1 AND withdrawn_at IS NULL
            AND (valid_to IS NULL OR valid_to > $2::date)`,
        [userAccountId, asOf],
      )

      await writeAudit({
        actorId: actor.userAccountId,
        actorRole: actor.roles[0] ?? null,
        realm: actor.realm,
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'deactivate',
        after: {
          status: 'deactivated',
          offboarded_at: isoRequired(now, 'offboarded_at'),
          offboarded_side: side,
        },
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

    const { rows: contracts } = await tx.query<{
      client_id: string
      contract_label: string
      client_name_ar: string
    }>(
      `SELECT cc.client_id,
              ${commercialContractLabelSql('cc', 'cl')} AS contract_label,
              cl.name_ar AS client_name_ar
         FROM commercial_contract cc JOIN client cl ON cl.id = cc.client_id
        WHERE cc.id = $1`,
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

    const reason = `انتهاء العقد التجاري ${contract.contract_label}`
    const suspended: string[] = []
    for (const account of accounts) {
      await suspendAccount(tx, {
        userAccountId: account.id,
        by,
        reason,
        after: {
          commercial_contract_id: commercialContractId,
          commercial_contract_code: contract.contract_label,
        },
      })
      suspended.push(account.id)
    }

    // Tell every commercial owner of this client — once per contract, not once per
    // suspended account, so a client with a dozen reps does not flood its own owner.
    //
    // `contract_expired` (PD-464, 0609): a fifteenth kind, because spec §1.4's fourteen had
    // no name for this event and N-1 would otherwise label it تصعيد.
    if (suspended.length > 0) {
      const owners = await commercialOwnersOf(tx, contract.client_id, this.asOf())
      for (const ownerId of owners) {
        await writeNotification(tx, {
          recipientUserId: ownerId,
          kind: 'contract_expired',
          severity: 'warning',
          titleAr: `انتهاء عقد ${contract.client_name_ar}`,
          bodyAr:
            `انتهى العقد التجاري ${contract.contract_label} الخاص بـ ${contract.client_name_ar}، ` +
            `وتم تعليق ${suspended.length} حساباً خارجياً تبعاً لذلك.`,
          entityType: 'commercial_contract',
          entityId: commercialContractId,
          dedupeKey: `contract_expired:${commercialContractId}:${ownerId}`,
        })
      }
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
 * Who may invite/reverify/offboard for a given client — the one gate all three share.
 * Tajwal always may; the endpoint's own permission decides which staff role. The
 * CLIENT's own external principal (any session bound to that client — PD-454's
 * `portals.external_admin.*` codes decide WHICH role reaches the route at all) may act
 * on its OWN client only: waiting for Tajwal to notice that somebody left the client is
 * the exact failure §5.8 exists to prevent, and PRD §8.5 frames this surface as the one
 * deciding whether a client rep can reach another client's data.
 *
 * Takes a bare account id and looks up BOTH realm and client_id itself, rather than
 * trusting a `Principal.realm` the caller already has: `invite()` only ever receives
 * `by: string` (`UserAdminService.invite`'s signature, `kernel/iam/phase1.ts`, out of
 * this task's file set), so a version that required a `Principal` could not be shared
 * with it. One query, one implementation, all three callers.
 */
async function assertActorSharesClient(
  tx: Tx,
  actorUserAccountId: string,
  clientId: string,
): Promise<void> {
  const { rows } = await tx.query<{ realm: Realm; client_id: string | null }>(
    'SELECT realm, client_id FROM user_account WHERE id = $1',
    [actorUserAccountId],
  )
  const actor = rows[0]
  // No row (a fixture's synthetic actor id, e.g. gates/p1's literal 'admin') behaves
  // like staff: unrestricted. A real external actor always has a real row.
  if (!actor || actor.realm === 'staff') return
  if (actor.client_id === clientId) return
  throw new NotAllowedHere(
    'لا يجوز لمسؤول عميل التصرف في حساب يتبع عميلاً آخر',
    'an external principal may only act on accounts of their own client',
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
  person_name_ar: string | null
  person_master_job_number: string | null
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
  withdrawn_at: Date | null
}

type ScopeDbRow = {
  user_account_id: string
  scope_kind: 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'
  scope_ref: string
  scope_label: string | null
  valid_from: string
  valid_to: string | null
  withdrawn_at: Date | null
}

export async function loadUserRows(
  filter: { ids?: readonly string[]; realm?: string; status?: string },
  viewerId: string,
): Promise<UserRow[]> {
  const pool = appPool()
  const values: unknown[] = []
  // The reserved job actor is an audit identity, not a person or an account the
  // IAM list/count contract should expose.
  const conditions: string[] = ['ua.is_system = false']
  if (filter.ids) {
    values.push([...filter.ids])
    conditions.push(`ua.id = ANY($${values.length})`)
  }
  if (filter.realm) {
    values.push(filter.realm)
    conditions.push(`ua.realm = $${values.length}`)
  }
  if (filter.status) {
    values.push(filter.status)
    conditions.push(`ua.status = $${values.length}`)
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const { rows } = await pool.query<UserDbRow>(
    `SELECT ua.id, ua.realm, ua.login, ua.display_name, ua.status, ua.legal_entity_id,
            ua.person_id, p.name_ar AS person_name_ar,
            p.master_job_number AS person_master_job_number,
            ua.client_id, ua.last_login_at, ua.created_at
       FROM user_account ua
       LEFT JOIN person p ON p.id = ua.person_id
       ${where}
      ORDER BY ua.created_at DESC, ua.id`,
    values,
  )
  return decorateUserRows(pool, rows, viewerId)
}

async function decorateUserRows(
  pool: ReturnType<typeof appPool>,
  rows: UserDbRow[],
  viewerId: string,
): Promise<UserRow[]> {
  if (rows.length === 0) return []

  const ids = rows.map((row) => row.id)
  const [{ rows: grants }, { rows: scopes }] = await Promise.all([
    pool.query<GrantDbRow>(
      `SELECT ur.user_account_id, ur.role_id, r.code, r.name_ar,
              ur.valid_from::text AS valid_from, ur.valid_to::text AS valid_to,
              ur.withdrawn_at
         FROM user_role ur JOIN role r ON r.id = ur.role_id
        WHERE ur.user_account_id = ANY($1)
        ORDER BY r.code, ur.valid_from`,
      [ids],
    ),
    pool.query<ScopeDbRow>(
      `SELECT data_scope.user_account_id, data_scope.scope_kind, data_scope.scope_ref,
              CASE data_scope.scope_kind
                WHEN 'legal_entity' THEN le.name_ar
                WHEN 'client' THEN cl.name_ar
                WHEN 'site' THEN si.name_ar
                WHEN 'department' THEN de.name_ar
                WHEN 'work_package' THEN wp.name
              END AS scope_label,
              data_scope.valid_from::text AS valid_from,
              data_scope.valid_to::text AS valid_to,
              data_scope.withdrawn_at
         FROM data_scope
         LEFT JOIN legal_entity le ON le.id = data_scope.scope_ref AND data_scope.scope_kind = 'legal_entity'
         LEFT JOIN client cl ON cl.id = data_scope.scope_ref AND data_scope.scope_kind = 'client'
         LEFT JOIN site si ON si.id = data_scope.scope_ref AND data_scope.scope_kind = 'site'
         LEFT JOIN department de ON de.id = data_scope.scope_ref AND data_scope.scope_kind = 'department'
         LEFT JOIN work_package wp ON wp.id = data_scope.scope_ref AND data_scope.scope_kind = 'work_package'
        WHERE data_scope.user_account_id = ANY($1)
        ORDER BY data_scope.scope_kind, data_scope.scope_ref, data_scope.valid_from`,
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
    person_name_ar: row.person_name_ar,
    person_master_job_number: row.person_master_job_number,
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
        // 0110: the dates alone cannot show a grant withdrawn on (or before) its start
        // day — A-13 reads this to draw the row closed and to leave it out of its next
        // complete-set PUT (a grant named again is granted again).
        withdrawn_at: iso(grant.withdrawn_at),
      })),
    scopes: scopes
      .filter((scope) => scope.user_account_id === row.id)
      .map((scope) => ({
        scope_kind: scope.scope_kind,
        scope_ref: scope.scope_ref,
        scope_label: scope.scope_label,
        valid_from: scope.valid_from,
        valid_to: scope.valid_to,
        withdrawn_at: iso(scope.withdrawn_at),
      })),
  }))
}

export async function loadUserRowsPage(
  filter: { realm?: string; status?: string },
  viewerId: string,
  page: PageWindow,
): Promise<{ rows: UserRow[]; total_row_count: number; totals: UserListTotals }> {
  const values: unknown[] = []
  // Keep the base row set and all three totals scoped to human accounts.
  const conditions: string[] = ['ua.is_system = false']
  if (filter.realm) {
    values.push(filter.realm)
    conditions.push(`ua.realm = $${values.length}`)
  }
  if (filter.status) {
    values.push(filter.status)
    conditions.push(`ua.status = $${values.length}`)
  }
  const result = await pagedList<UserDbRow, UserListTotals>(appPool(), {
    // The person join is what lets A-13 show «إبراهيم السعودي — 80228» on an ESS row
    // instead of a ULID; the qualifying aliases keep `status`/`created_at` from being
    // read off `person`, which has both.
    select: 'ua.id, ua.realm, ua.login, ua.display_name, ua.status, ua.legal_entity_id, ua.person_id, p.name_ar AS person_name_ar, p.master_job_number AS person_master_job_number, ua.client_id, ua.last_login_at, ua.created_at',
    from: 'user_account ua LEFT JOIN person p ON p.id = ua.person_id',
    where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : undefined,
    values,
    orderBy: ['created_at DESC', 'id ASC'],
    aggregates: {
      active_count: "count(*) FILTER (WHERE status = 'active')::int",
      suspended_count: "count(*) FILTER (WHERE status = 'suspended')::int",
      external_count: "count(*) FILTER (WHERE realm = 'external')::int",
    },
    mapTotals: (row) => ({
      active_count: Number(row.active_count ?? 0),
      suspended_count: Number(row.suspended_count ?? 0),
      external_count: Number(row.external_count ?? 0),
    }),
    page,
  })
  return {
    rows: await decorateUserRows(appPool(), result.rows, viewerId),
    total_row_count: result.total_row_count,
    totals: result.totals,
  }
}

// ------------------------------------------------------------------ factory

export function createExternalUserServiceImpl(deps: JobDeps): ExternalUserService {
  return new PgExternalUserService(deps.clock)
}
