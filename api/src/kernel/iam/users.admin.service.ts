import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  ESS_ROLE_CODE,
  IAM_GRANT_LABEL_AR,
  type AcceptInvitationInput,
  type DeactivateUserInput,
  type ExternalRepRow,
  type FieldVisibilityRow,
  type InviteUserInput,
  type LinkUserPersonInput,
  type OffboardUserInput,
  type ReactivateUserInput,
  type ReverifyUserInput,
  type SetFieldVisibilityInput,
  type SetUserRolesInput,
  type SetUserScopesInput,
  type UserRow,
  type UsersQuery,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { today, type BusinessDate } from '../../platform/time.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { Principal } from './index.js'
import type { ExternalUserService, UserAdminService } from './phase1.js'
import { SELF_GRANT_CODE } from './phase1.js'
import {
  assertRealmLaw,
  grantRolesAndScopes,
  InvitationNotPending,
  invitationTokenHash,
  isoRequired,
  loadUserRow,
  loadUserRowsPage,
  newInvitationToken,
  requireReason,
  revokeSessionsOf,
  spendInvitation,
  writeAudit,
} from './external.service.js'
import type { InvitationIssued } from './phase1.js'

/**
 * User administration (A-13) — spec §2.5 and §4, `phase1.ts`'s `UserAdminService`.
 *
 * One service over the whole `/users` surface, because that is one endpoint table and
 * one screen. The EXTERNAL half of the lifecycle is DELEGATED to `ExternalUserService`
 * rather than duplicated, so the realm law and the re-verification clock each have
 * exactly one home; this file owns the staff half, the dated grants and the
 * field-visibility matrix.
 *
 * Everything that widens what somebody can see is sensitive (§5.8): `reason` is
 * mandatory, the refusal without one is 422 `ReasonRequired` (PD-44), and the audit
 * event commits in the same transaction as the change (AD-7) — a role grant without
 * its audit event is not a smaller problem.
 */

/** Spec §2.5: the invitation link is good for 72 hours and then it is not. */
const INVITATION_TTL_HOURS = 72

/** 409 when a user edits their OWN roles, scopes or visibility (spec §2.5 and §4). */
class SelfGrant extends DomainError {
  constructor(what: string) {
    super({
      code: SELF_GRANT_CODE,
      status: 409,
      messageAr: 'لا يجوز للمستخدم تعديل صلاحيات حسابه بنفسه',
      messageEn: `a user may not change their own ${what}`,
      details: { field: what },
    })
  }
}

/** 422: `reactivate` on an account that is not `deactivated` — there is nothing to undo. */
class AccountNotDeactivated extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'الحساب ليس معطّلاً، لا شيء لإعادة تفعيله',
      messageEn: 'this account is not deactivated; there is nothing to reactivate',
    })
  }
}

/** 422: `reactivate` on an OFFBOARDED client rep — §5.8 re-invites, it does not resurrect. */
class AccountOffboarded extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'أُنهي هذا الحساب من جهة العميل؛ يُدعى المندوب من جديد بدل إعادة تفعيله',
      messageEn: 'this client representative was offboarded; re-invite them instead of reactivating',
    })
  }
}

/**
 * 422: an `employee_self_service` invite with no `person_id`. The person IS the scope:
 * S-1 reads only `user_account.person_id` (`employeePersonOf`, portal-scope.ts), so an
 * ESS login with no person is a portal account that can see nothing and that nobody can
 * trace to an employee. The API refuses it rather than creating a dead login.
 */
class EssPersonRequired extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'دعوة حساب «الخدمة الذاتية للموظف» تتطلب اختيار الموظف المرتبط بها',
      messageEn: 'an employee_self_service invitation requires the person it belongs to',
      details: { field: 'person_id' },
    })
  }
}

/**
 * 422: `person_id` on anything but an `employee_self_service` invite, or a person link
 * on a non-ESS account. The link has exactly one meaning — an ESS login's «me» — and a
 * person bound to an ordinary staff role would be a binding nothing scopes to.
 */
class PersonLinkEssOnly extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'ربط الحساب بموظف متاح لحساب «الخدمة الذاتية للموظف» فقط',
      messageEn: 'a person link is only accepted on an employee_self_service account',
      details: { field: 'person_id' },
    })
  }
}

/**
 * 422: the person a link names does not resolve FOR THIS CALLER — PD-192. The same shape
 * whether the id is unknown or belongs to another legal entity: distinguishing the two
 * (a 404 for one, a 422 for the other) would tell a caller that an id exists somewhere
 * they cannot see. The lookup below is scoped to the caller's legal entity, so a foreign
 * id is simply "not found for you".
 */
class PersonNotInCallerScope extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'الموظف غير موجود ضمن الكيان',
      messageEn: 'the person does not resolve within the caller\'s legal entity',
      details: { field: 'person_id' },
    })
  }
}

/**
 * 409: the person already has a live `employee_self_service` login. One employee, one
 * self-service door — a second login for the same person is either a mistake or two
 * accounts whose audit trails would have to be read together to make sense of either.
 * Conflict, not validation: the payload is well-formed; the estate it lands on is not.
 * The message names the account already there so the admin can open IT instead.
 */
class EssPersonAlreadyLinked extends DomainError {
  constructor(existingAccountId: string, login: string | null) {
    super({
      code: DOMAIN_ERROR_CODES.EssPersonAlreadyLinked,
      status: 409,
      messageAr: `لهذا الموظف حساب خدمة ذاتية قائم بالفعل${login ? ` باسم الدخول ${login}` : ''}`,
      messageEn: `this person already has an employee_self_service account${login ? ` (${login})` : ''}`,
      details: { field: 'person_id', user_account_id: existingAccountId },
    })
  }
}

/** True when `error` carries SQLSTATE 23P01 — a `gist EXCLUDE` violation. */
function isExcludeViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === '23P01'
  )
}

/**
 * `user_role_no_overlap` and `data_scope_no_overlap` are the truth about "one live
 * grant at a time", and a 23P01 bubbling out of a service is a 500 the form cannot
 * bind to an input. Surfaced as the 409 CONVENTIONS §4 promises instead.
 *
 * `DatedRowStarted` rather than a new code: a dated row whose period collides with one
 * already on file is the same family of refusal — "this period is already spoken for" —
 * as the in-place edit of a row that has already begun (PD-40 closes the union, and
 * inventing a module-local string is exactly what it forbids).
 */
async function mappingOverlap<T>(what: 'role' | 'data scope', write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (!isExcludeViolation(error)) throw error
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: `المنح المطلوب لـ ${IAM_GRANT_LABEL_AR[what]} يتقاطع زمنياً مع منح قائم`,
      messageEn: `the requested ${what} grant overlaps one already on file`,
      details: { entity: what },
    })
  }
}

type DatedRow = { id: string; valid_from: string; valid_to: string | null }

/**
 * Ends a dated grant that the new complete set no longer contains.
 *
 * There is no DELETE grant on any business table (INV-10, migration 0002), and there
 * should not be: a grant that was live and is then erased is a period of access nobody
 * can account for afterwards. So a withdrawn grant is closed and the row stays.
 *
 * Closing it by shortening `valid_to` alone could not express the case that matters most
 * (P1-FIX-07). `user_role_valid_range` refuses `valid_to = valid_from`, so a grant
 * starting TODAY had to be closed at `valid_from + 1 day` and stayed live until midnight,
 * and a FUTURE-dated one came into force on its start date exactly as if nobody had
 * withdrawn it — while the PUT reported success. An admin who granted `super_admin` by
 * mistake and corrected it thirty seconds later kept the role for the rest of the day.
 *
 * Migration 0110's `withdrawn_at` is what a date column could not say. It is always
 * stamped; `valid_to` is additionally brought in to `asOf` when the grant was already
 * live, so the DATES still read as the history of what was granted and for how long,
 * and the TIMESTAMP says when somebody took it back. Every reader of a live grant filters
 * on `withdrawn_at IS NULL` (kernel/iam/index.ts).
 */
function closingDateFor(row: DatedRow, asOf: BusinessDate): string | null {
  // Already over: nothing to withdraw, and re-stamping it would date the withdrawal to
  // a day on which nobody withdrew anything.
  if (row.valid_to !== null && row.valid_to <= asOf) return null
  // Not yet started — the dates stay as granted; `withdrawn_at` alone ends it.
  if (row.valid_from >= asOf) return row.valid_from
  return asOf
}

/**
 * Validates a `person_id` about to be written onto a staff `user_account`: the person
 * resolves WITHIN the caller's legal entity and holds no other live
 * `employee_self_service` login.
 *
 * PD-192: the person lookup is scoped by the caller's legal entity, so an unknown id and
 * an id of another entity are the SAME 422 `ValidationFailed` — a caller cannot learn
 * that an id exists by watching which refusal comes back. Both are checked in the
 * caller's transaction, and the person row is locked so two concurrent links of the same
 * person cannot both pass the last check. `excludeAccountId` is the account being
 * relinked: its own current link must not count as a clash.
 *
 * The legal-entity rule is not decoration. S-1's `attendance()` read filters
 * `legal_entity_id = actor.legalEntityId` (employee-portal.service.ts) while its payslip
 * read is scoped by the same entity, so binding a person from another entity would
 * create a login that opens to an empty portal — the account would exist and show
 * nothing. The person's entity is returned so the account can be moved onto it.
 */
async function assertPersonLinkable(
  tx: Tx,
  personId: string,
  by: string,
  excludeAccountId: string | null,
): Promise<{ legalEntityId: string }> {
  const { rows: actorRows } = await tx.query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM user_account WHERE id = $1',
    [by],
  )
  const actorEntity = actorRows[0]?.legal_entity_id
  if (actorEntity === undefined) throw new Error(`user_account ${by} does not exist`)

  const { rows: personRows } = await tx.query<{ legal_entity_id: string }>(
    // Locked so two concurrent attempts to bind the SAME person serialize here: the
    // duplicate query below must not run twice against a snapshot that predates either
    // insert. The invite path creates a new account, so the person row is the only row
    // both attempts share. Scoped, so a foreign id is indistinguishable from a missing
    // one (PD-192).
    'SELECT legal_entity_id FROM person WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE',
    [personId, actorEntity],
  )
  const person = personRows[0]
  if (!person) throw new PersonNotInCallerScope()

  const { rows: existing } = await tx.query<{ id: string; login: string }>(
    `SELECT ua.id, ua.login
       FROM user_account ua
       JOIN user_role ur ON ur.user_account_id = ua.id
       JOIN role r ON r.id = ur.role_id AND r.code = $2
      WHERE ua.person_id = $1
        AND ua.status <> 'deactivated'
        AND ($3::text IS NULL OR ua.id <> $3)
        AND ur.withdrawn_at IS NULL
        AND ur.valid_from <= CURRENT_DATE
        AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
      LIMIT 1`,
    [personId, ESS_ROLE_CODE, excludeAccountId],
  )
  const clash = existing[0]
  if (clash) throw new EssPersonAlreadyLinked(clash.id, clash.login)

  return { legalEntityId: person.legal_entity_id }
}

class PgUserAdminService implements UserAdminService {
  constructor(private readonly external: ExternalUserService) {}

  async list(
    query: UsersQuery,
    viewerId: string,
  ): Promise<{
    rows: UserRow[]
    total_row_count: number
    totals: { active_count: number; suspended_count: number; external_count: number }
  }> {
    return loadUserRowsPage(
      { realm: query.realm, status: query.status },
      viewerId,
      {
        page: query.page,
        limit: query.limit,
        offset: (query.page - 1) * query.limit,
      },
    )
  }

  async invite(input: InviteUserInput, by: string): Promise<InvitationIssued> {
    // The law is checked HERE as well as inside the external branch: a staff invite
    // carrying a client_id never reaches `ExternalUserService` at all, and it is the
    // quiet half — it reads like a harmless narrowing and is in fact an internal
    // account a later scope join will treat as a customer's.
    assertRealmLaw(input)
    if (input.realm === 'external') return this.external.invite(input, by)

    const token = newInvitationToken()
    const asOf = today()
    const id = ulid()
    const expiresAt = await withTransaction(async (tx) => {
      // The person link is only meaningful on an ESS account, and an ESS account is
      // meaningless without a person. The role ids in the payload are not enough to
      // answer this: the law is about the role's CODE, so it is resolved here.
      const { rows: essRows } = await tx.query<{ id: string }>(
        'SELECT id FROM role WHERE code = $1',
        [ESS_ROLE_CODE],
      )
      const essRoleId = essRows[0]?.id
      const isEss = essRoleId !== undefined && input.roles.includes(essRoleId)
      const personId = input.person_id ?? null
      if (isEss && personId === null) throw new EssPersonRequired()
      if (!isEss && personId !== null) throw new PersonLinkEssOnly()
      const link = personId === null ? null : await assertPersonLinkable(tx, personId, by, null)

      const { rows } = await tx.query<{ invitation_expires_at: Date }>(
        `INSERT INTO user_account
           (id, realm, login, display_name, client_id, status, password_hash,
            invitation_token_hash, invitation_expires_at, person_id, legal_entity_id, created_by)
         VALUES ($1, 'staff', $2, $3, NULL, 'invited', NULL, $4,
                 now() + make_interval(hours => $5::int), $6,
                 COALESCE($7::text, default_legal_entity_id()), $8)
         RETURNING invitation_expires_at`,
        [
          id,
          input.login,
          input.display_name,
          invitationTokenHash(token),
          INVITATION_TTL_HOURS,
          personId,
          link?.legalEntityId ?? null,
          by,
        ],
      )
      await grantRolesAndScopes(tx, {
        userAccountId: id,
        roles: input.roles,
        scopes: input.scopes,
        by,
        validFrom: asOf,
      })
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'user_account',
        entityId: id,
        action: 'create',
        after: { status: 'invited', realm: 'staff', login: input.login, person_id: personId },
      })
      const row = rows[0]
      if (!row) throw new Error(`user_account ${id} was not inserted`)
      return isoRequired(row.invitation_expires_at, 'user_account.invitation_expires_at')
    })

    return { user: await loadUserRow(id, by), token, expiresAt }
  }

  /**
   * `POST /users/{id}/link-person` — bind or rebind an EXISTING ESS account to a
   * person. Relinking is the same authority as inviting (`iam.users.invite`): this is
   * the ESS login's own administration, not a new grant — the role set is untouched,
   * and only the `person_id` the portal scopes to changes. Sensitive, so `reason` is
   * required and the audit event carries the before/after link in the same transaction.
   *
   * The account is locked (`FOR UPDATE`) before the duplicate check, so a concurrent
   * link of the same person to two accounts cannot slip through the
   * one-live-ESS-account-per-person rule.
   */
  async linkPerson(
    userAccountId: string,
    input: LinkUserPersonInput,
    actor: Principal,
  ): Promise<UserRow> {
    // Reuse the invite authority's own reason prompt: this route carries the same code
    // (`iam.users.invite`), and `IAM_SENSITIVE_ACTIONS` already lists it.
    const reason = requireReason(input.reason, 'iam.users.invite')
    await withTransaction(async (tx) => {
      const { rows } = await tx.query<{ realm: string; person_id: string | null }>(
        'SELECT realm, person_id FROM user_account WHERE id = $1 FOR UPDATE',
        [userAccountId],
      )
      const account = rows[0]
      if (!account) throw new Error(`user_account ${userAccountId} does not exist`)
      if (account.realm !== 'staff') throw new PersonLinkEssOnly()

      // Only an account that HOLDS the ESS role may carry the link: a person bound to
      // an ordinary staff account is a binding nothing scopes to, and it would also
      // make the one-live-ESS-account-per-person check see a login S-1 never serves.
      const { rows: ess } = await tx.query<{ id: string }>(
        `SELECT ur.id
           FROM user_role ur JOIN role r ON r.id = ur.role_id
          WHERE ur.user_account_id = $1
            AND r.code = $2
            AND ur.withdrawn_at IS NULL
            AND ur.valid_from <= CURRENT_DATE
            AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
          LIMIT 1`,
        [userAccountId, ESS_ROLE_CODE],
      )
      if (!ess[0]) throw new PersonLinkEssOnly()

      const link = await assertPersonLinkable(tx, input.person_id, actor.userAccountId, userAccountId)
      await tx.query(
        'UPDATE user_account SET person_id = $2, legal_entity_id = $3 WHERE id = $1',
        [userAccountId, input.person_id, link.legalEntityId],
      )
      await writeAudit({
        actorId: actor.userAccountId,
        actorRole: actor.roles[0] ?? null,
        realm: actor.realm,
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'update',
        before: { person_id: account.person_id },
        after: { person_id: input.person_id },
        reason,
      })
    })
    return loadUserRow(userAccountId, actor.userAccountId)
  }

  async resendInvitation(userAccountId: string, by: string): Promise<InvitationIssued> {
    const { rows } = await appPool().query<{ realm: string }>(
      'SELECT realm FROM user_account WHERE id = $1',
      [userAccountId],
    )
    const realm = rows[0]?.realm
    if (realm === undefined) throw new Error(`user_account ${userAccountId} does not exist`)
    if (realm === 'external') return this.external.resendInvitation(userAccountId, by)

    const token = newInvitationToken()
    const expiresAt = await withTransaction(async (tx) => {
      const before = await statusOf(tx, userAccountId)
      if (before !== 'invited') throw new InvitationNotPending()

      const { rows } = await tx.query<{ invitation_expires_at: Date }>(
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
        after: { status: 'invited', realm: 'staff' },
        reason: 'إعادة إرسال دعوة',
      })
      const row = rows[0]
      if (!row) throw new Error(`user_account ${userAccountId} was not updated`)
      return isoRequired(row.invitation_expires_at, 'user_account.invitation_expires_at')
    })

    return { user: await loadUserRow(userAccountId, by), token, expiresAt }
  }

  async acceptInvitation(
    userAccountId: string,
    input: AcceptInvitationInput,
  ): Promise<UserRow> {
    const { rows } = await appPool().query<{ realm: string }>(
      'SELECT realm FROM user_account WHERE id = $1',
      [userAccountId],
    )
    // The external branch starts the re-verification clock; the staff branch has no
    // clock to start. Both spend the SAME one-time token on `user_account` (PD-37).
    if (rows[0]?.realm === 'external') {
      await this.external.accept(userAccountId, input)
      return loadUserRow(userAccountId, userAccountId)
    }

    await withTransaction(async (tx) => {
      // No injected clock on this surface, and none is wanted: the staff invitation's
      // expiry is compared against the DATABASE's clock, which is the same clock that
      // stamped `invitation_expires_at` on the way in.
      await spendInvitation(tx, userAccountId, input)
      await writeAudit({
        actorId: userAccountId,
        realm: 'staff',
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'update',
        after: { status: 'active' },
      })
    })
    return loadUserRow(userAccountId, userAccountId)
  }

  async deactivate(
    userAccountId: string,
    input: DeactivateUserInput,
    by: string,
  ): Promise<UserRow> {
    const reason = requireReason(input.reason, 'iam.users.deactivate')
    await withTransaction(async (tx) => {
      const before = await statusOf(tx, userAccountId)
      // Archival, not deletion (INV-10): the row stays, the status changes, and the
      // three `deactivated_*` columns are set TOGETHER because
      // `user_account_deactivation_is_reasoned` demands them together — the service
      // says what the schema says rather than leaving the CHECK to catch it.
      await tx.query(
        `UPDATE user_account
            SET status = 'deactivated', deactivated_at = now(),
                deactivated_by = $2, deactivation_reason = $3
          WHERE id = $1`,
        [userAccountId, by, reason],
      )
      // In the SAME transaction (PD-3): the session ROW is the truth, so the change
      // takes effect now rather than when a cookie would have expired.
      await revokeSessionsOf(tx, userAccountId, reason)
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'deactivate',
        before: { status: before },
        after: { status: 'deactivated' },
        reason,
      })
    })
    return loadUserRow(userAccountId, by)
  }

  async reactivate(
    userAccountId: string,
    input: ReactivateUserInput,
    by: string,
  ): Promise<UserRow> {
    const reason = requireReason(input.reason, 'iam.users.reactivate')
    await withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        status: string
        password_hash: string | null
        offboarded_at: Date | null
      }>(
        `SELECT ua.status, ua.password_hash, l.offboarded_at
           FROM user_account ua
           LEFT JOIN external_user_link l ON l.user_account_id = ua.id
          WHERE ua.id = $1
            FOR UPDATE OF ua`,
        [userAccountId],
      )
      const account = rows[0]
      if (!account) throw new Error(`user_account ${userAccountId} does not exist`)
      if (account.status !== 'deactivated') throw new AccountNotDeactivated()
      // §5.8: an offboarded client rep is a CLOSED lifecycle — the link carries who
      // ended it and from which side, and the delegations and scopes it closed are
      // not coming back with a status flip. The client re-invites through A-18.
      if (account.offboarded_at !== null) throw new AccountOffboarded()

      // An account that never set a password (deactivated while still `invited`) goes
      // back to `invited`, not `active`: `active` with no hash is a door with no key
      // and no way to issue one, since `resendInvitation` refuses anything but `invited`.
      const status = account.password_hash === null ? 'invited' : 'active'
      // The three `deactivated_*` columns clear TOGETHER, the mirror of how
      // `deactivate` set them; the audit event below is where the history stays.
      await tx.query(
        `UPDATE user_account
            SET status = $2, deactivated_at = NULL, deactivated_by = NULL,
                deactivation_reason = NULL
          WHERE id = $1`,
        [userAccountId, status],
      )
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'user_account',
        entityId: userAccountId,
        action: 'activate',
        before: { status: 'deactivated' },
        after: { status },
        reason,
      })
    })
    return loadUserRow(userAccountId, by)
  }

  async reverify(
    userAccountId: string,
    input: ReverifyUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow> {
    return this.external.reverify(userAccountId, input, actor)
  }

  async offboard(
    userAccountId: string,
    input: OffboardUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow> {
    return this.external.offboard(userAccountId, input, actor)
  }

  async setRoles(
    userAccountId: string,
    input: SetUserRolesInput,
    actor: Principal,
  ): Promise<UserRow> {
    // Whatever permissions the actor holds. Widening what you can do yourself is the
    // grant nobody may write, and the check needs the session's account id, which no
    // payload carries — so no schema refinement can ever make it.
    if (userAccountId === actor.userAccountId) throw new SelfGrant('roles')
    const reason = requireReason(input.reason, 'iam.users.grant_role')
    const asOf = today()

    await mappingOverlap('role', () =>
      withTransaction(async (tx) => {
        const { rows: existing } = await tx.query<
          DatedRow & { role_id: string; withdrawn_at: Date | null }
        >(
          `SELECT id, role_id, valid_from::text AS valid_from, valid_to::text AS valid_to,
                  withdrawn_at
             FROM user_role WHERE user_account_id = $1 FOR UPDATE`,
          [userAccountId],
        )
        const wanted = input.grants.map((grant) => ({
          key: `${grant.role_id}|${grant.valid_from}|${grant.valid_to ?? ''}`,
          grant,
        }))
        const kept = new Set<string>()

        // The PUT is the COMPLETE set, so a grant the payload no longer names is
        // withdrawn — by being CLOSED, never by being deleted (see `closingDateFor`).
        for (const row of existing) {
          const key = `${row.role_id}|${row.valid_from}|${row.valid_to ?? ''}`
          if (wanted.some((w) => w.key === key)) {
            kept.add(key)
            // A grant the payload names again is granted again. Without this the row
            // stays `withdrawn_at`-stamped — dead — while the endpoint reports it as
            // held and `user_role_no_overlap` refuses a fresh row over the same period:
            // a grant that is present, returned, and carries nothing.
            if (row.withdrawn_at !== null) {
              await tx.query('UPDATE user_role SET withdrawn_at = NULL WHERE id = $1', [row.id])
            }
            continue
          }
          // Already withdrawn and not named again: leave it as it is. `closingDateFor`
          // reads dates only, and a grant withdrawn on (or before) its start day keeps
          // `valid_to` open (0110) — without this, every later PUT would re-stamp
          // `withdrawn_at` to a moment at which nobody withdrew anything.
          if (row.withdrawn_at !== null) continue
          const closeOn = closingDateFor(row, asOf)
          if (closeOn === null) continue
          // `valid_to` moves only for a grant that was already live; `withdrawn_at` ends
          // every withdrawal, including one on the grant's own first day (0110).
          await tx.query(
            `UPDATE user_role
                SET valid_to = CASE WHEN $2::date > valid_from THEN $2::date ELSE valid_to END,
                    withdrawn_at = now()
              WHERE id = $1`,
            [row.id, closeOn],
          )
        }

        for (const { key, grant } of wanted) {
          if (kept.has(key)) continue
          await tx.query(
            `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from, valid_to)
             VALUES ($1, $2, $3, $4, $5::date, $6::date)`,
            [ulid(), userAccountId, grant.role_id, actor.userAccountId, grant.valid_from, grant.valid_to],
          )
        }

        await writeAudit({
          actorId: actor.userAccountId,
          actorRole: actor.roles[0] ?? null,
          realm: actor.realm,
          entityType: 'user_account',
          entityId: userAccountId,
          action: 'update',
          // The whole set before and after, so the event can be READ without replaying
          // a history — which is the reason this endpoint is a PUT and not a delta.
          before: { roles: existing },
          after: { roles: input.grants },
          reason,
        })
      }),
    )
    return loadUserRow(userAccountId, actor.userAccountId)
  }

  async setScopes(
    userAccountId: string,
    input: SetUserScopesInput,
    actor: Principal,
  ): Promise<UserRow> {
    if (userAccountId === actor.userAccountId) throw new SelfGrant('scopes')
    const reason = requireReason(input.reason, 'iam.users.set_scope')
    const asOf = today()

    await mappingOverlap('data scope', () =>
      withTransaction(async (tx) => {
        const { rows: existing } = await tx.query<
          DatedRow & { scope_kind: string; scope_ref: string; withdrawn_at: Date | null }
        >(
          `SELECT id, scope_kind, scope_ref,
                  valid_from::text AS valid_from, valid_to::text AS valid_to, withdrawn_at
             FROM data_scope WHERE user_account_id = $1 FOR UPDATE`,
          [userAccountId],
        )
        const wanted = input.scopes.map((scope) => ({
          key: `${scope.scope_kind}|${scope.scope_ref}|${scope.valid_from}|${scope.valid_to ?? ''}`,
          scope,
        }))
        const kept = new Set<string>()

        for (const row of existing) {
          const key = `${row.scope_kind}|${row.scope_ref}|${row.valid_from}|${row.valid_to ?? ''}`
          if (wanted.some((w) => w.key === key)) {
            kept.add(key)
            // Named again is granted again — see `setRoles` for why the revival is not
            // optional.
            if (row.withdrawn_at !== null) {
              await tx.query('UPDATE data_scope SET withdrawn_at = NULL WHERE id = $1', [row.id])
            }
            continue
          }
          // Already withdrawn and not named again — see `setRoles`.
          if (row.withdrawn_at !== null) continue
          const closeOn = closingDateFor(row, asOf)
          if (closeOn === null) continue
          await tx.query(
            `UPDATE data_scope
                SET valid_to = CASE WHEN $2::date > valid_from THEN $2::date ELSE valid_to END,
                    withdrawn_at = now()
              WHERE id = $1`,
            [row.id, closeOn],
          )
        }

        for (const { key, scope } of wanted) {
          if (kept.has(key)) continue
          await tx.query(
            `INSERT INTO data_scope
               (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from, valid_to)
             VALUES ($1, $2, $3, $4, $5, $6::date, $7::date)`,
            [
              ulid(),
              userAccountId,
              scope.scope_kind,
              scope.scope_ref,
              actor.userAccountId,
              scope.valid_from,
              scope.valid_to,
            ],
          )
        }

        await writeAudit({
          actorId: actor.userAccountId,
          actorRole: actor.roles[0] ?? null,
          realm: actor.realm,
          entityType: 'user_account',
          entityId: userAccountId,
          action: 'update',
          before: { scopes: existing },
          after: { scopes: input.scopes },
          reason,
        })
      }),
    )
    return loadUserRow(userAccountId, actor.userAccountId)
  }

  async fieldVisibility(roleId: string): Promise<FieldVisibilityRow[]> {
    const { rows } = await appPool().query<FieldVisibilityRow>(
      `SELECT entity, field, visibility FROM field_visibility
        WHERE role_id = $1 ORDER BY entity, field`,
      [roleId],
    )
    return rows
  }

  async fieldVisibilityPage(
    roleId: string,
    page: PageWindow,
  ): Promise<{ rows: FieldVisibilityRow[]; total_row_count: number; totals: Record<string, never> }> {
    const { rows, total_row_count } = await pagedList<FieldVisibilityRow>(appPool(), {
      select: 'entity, field, visibility',
      from: 'field_visibility',
      where: 'role_id = $1',
      values: [roleId],
      orderBy: ['entity ASC', 'field ASC'],
      page,
    })
    return { rows, total_row_count, totals: {} }
  }

  async setFieldVisibility(
    roleId: string,
    input: SetFieldVisibilityInput,
    by: string,
  ): Promise<FieldVisibilityRow[]> {
    const reason = requireReason(input.reason, 'iam.role.set_field_visibility')
    const before = await this.fieldVisibility(roleId)

    await withTransaction(async (tx) => {
      for (const row of input.rows) {
        await tx.query(
          `INSERT INTO field_visibility (role_id, entity, field, visibility)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (role_id, entity, field) DO UPDATE SET visibility = EXCLUDED.visibility`,
          [roleId, row.entity, row.field, row.visibility],
        )
      }
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'role',
        entityId: roleId,
        action: 'update',
        before: { field_visibility: before },
        after: { field_visibility: input.rows },
        reason,
      })
    })
    return this.fieldVisibility(roleId)
  }
}

async function statusOf(tx: Tx, userAccountId: string): Promise<string | null> {
  const { rows } = await tx.query<{ status: string }>(
    'SELECT status FROM user_account WHERE id = $1 FOR UPDATE',
    [userAccountId],
  )
  return rows[0]?.status ?? null
}

export function createUserAdminServiceImpl(deps: {
  external: ExternalUserService
}): UserAdminService {
  return new PgUserAdminService(deps.external)
}
