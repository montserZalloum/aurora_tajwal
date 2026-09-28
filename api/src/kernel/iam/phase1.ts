import type {
  AcceptInvitationInput,
  CreateDelegationInput,
  DeactivateUserInput,
  DelegationListTotals,
  DelegationRow,
  DelegationsQuery,
  ExternalRepRow,
  ExternalUserListTotals,
  FieldVisibilityRow,
  InviteUserInput,
  LinkUserPersonInput,
  OffboardUserInput,
  ReactivateUserInput,
  ReverifyUserInput,
  RevokeDelegationInput,
  SetFieldVisibilityInput,
  SetUserRolesInput,
  SetUserScopesInput,
  UserRow,
  UserListTotals,
  UsersQuery,
} from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'
import type { BusinessDate } from '../../platform/time.js'
import type { Principal } from './index.js'
import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { createDelegationServiceImpl } from './delegation.service.js'
import { createExternalUserServiceImpl } from './external.service.js'
import { createUserAdminServiceImpl } from './users.admin.service.js'

/**
 * kernel/iam, phase 1 — user administration (A-13), the client-rep lifecycle (A-18)
 * and delegations. PRD §3.2.9, §5.8 and §7.3; phase-1 spec §1.5, §2.5 and §4's users
 * and delegations rows; migration 0105_iam_completion.sql over phase 0's 0005_iam.sql.
 *
 * Signatures are fixed here so the P1-T02 gate specs can import them today and fail
 * with "P1-T09 has not run" rather than "module not found"; the bodies are P1-T09.
 *
 * ## Why this is a SECOND file and not more of `./index.js`
 *
 * `kernel/iam/index.ts` is phase 0's landed kernel — `Principal`, `ScopeContext`,
 * `scoped()`, `project()`, `can()`, `buildScopeContext()` and the realm machinery —
 * and the session guard loads it on every request in the system. Three reasons keep
 * phase 1 out of it:
 *
 *   1. That file is working, green code; every export here throws. Appending
 *      declarations to it would put a throwing factory inside the module the login
 *      path imports, where a mis-wired dependency injection surfaces as a 500 on
 *      `/auth/login` rather than as a red phase-1 spec.
 *   2. The dependency runs ONE WAY. This file imports `Principal` from './index.js'
 *      and nothing there imports back, so phase 0's kernel stays loadable against a
 *      database that has 0005 and not 0104/0105 — which is the database every phase-0
 *      spec still runs against.
 *   3. Two lanes. P1-T09 owns this file and touches nothing phase 0 owns, exactly the
 *      way `kernel/rules/index.ts` keeps its four `*.factories.ts` apart so that two
 *      implementers running at once never edit the same file.
 *
 * The same precedent covers the bodies: P1-T09 may move each factory's body into
 * `external.ts` / `users.admin.ts` / `delegation.ts` (its file list in tasks.md) and
 * re-export it from here, which is what `kernel/rules/index.ts` does with
 * `createTemplateRegistry` and the rest.
 *
 * ## The realm law lives on the invite path
 *
 * `realm = 'external'` REQUIRES a `client_id`; `realm = 'staff'` REFUSES one (spec
 * §2.5). 0105_iam_completion.sql explains at length why it is not a CHECK: phase 0
 * seeded U-171 («ممثل العميل») before `client` existed, so a constraint added now
 * would be false of a seeded row. The law therefore lives in `invite()` — here, in
 * one place, pinned by `gates/p1/external-lifecycle.spec.ts`.
 *
 * ## Silence deactivates
 *
 * A client representative is an employee of the CLIENT, not of Tajwal (§5.8). No HR
 * event in this system will ever deactivate him: an ex-employee of the client keeps
 * approving attendance sheets indefinitely, because on Tajwal's side nothing happened
 * and on the client's side the account is invisible. So the account carries a clock —
 * `external_user_link.reverify_due_at` — a sponsor advances it, and the date passing
 * SUSPENDS the account. Silence DEACTIVATES; it does not extend. Nothing in this file
 * treats "nobody objected" as consent, and no code path may push the due date forward
 * except `accept()` and `reverify()`, each of which records who confirmed.
 *
 * ## Everything here is sensitive
 *
 * §5.8 marks role, scope and visibility changes, deactivation and offboarding
 * `is_sensitive`: `reason` is part of the payload (the contracts' `reasonText`, min 3)
 * and the API answers 422 `ReasonRequired` without one. The audit event carries actor,
 * role, reason, ip and station, and commits in the SAME transaction as the change
 * (AD-7) — a role grant without its audit event is not a smaller problem.
 */

/**
 * The clock, as a DEPENDENCY rather than a global. `gates/p1/external-lifecycle.spec.ts`
 * advances a fake clock past `reverify_due_at` and runs the lapse job; that test is
 * impossible if any body here calls `new Date()`. Every business DATE is still derived
 * through `platform/time.ts` (`today(clock.now())`), so Asia/Amman conversion keeps
 * happening in exactly one place (CONVENTIONS §3) — this injects the instant, not a
 * second timezone.
 *
 * Local to this file until a second module needs it, at which point it moves to
 * `platform/time.ts`: one definition is better than two that drift.
 */
export type Clock = { now(): Date }

/**
 * 409 when a user edits their OWN roles or scopes (spec §2.5 and §4). The check needs
 * the session's account id, which no payload carries, so no schema refinement can make
 * it; `userRowSchema.is_self` is the server telling A-13 to render that row read-only,
 * and this is the refusal behind it.
 *
 * Re-exported from `DOMAIN_ERROR_CODES` rather than declared as a literal here, so the
 * service and the gate spec cannot drift onto two spellings of one refusal.
 */
export const SELF_GRANT_CODE = DOMAIN_ERROR_CODES.SelfGrant

/**
 * What `invite()` hands back. The token is returned ONCE, to be emailed by the caller:
 * only its hash is stored (`user_account.invitation_token_hash`), because an
 * invitation table that holds live tokens is a table whose backup grants access.
 * Nothing may log this value and nothing may read it back.
 */
export type InvitationIssued = {
  user: UserRow
  /** The one-time secret from the emailed link. 72 h (spec §2.5). */
  token: string
  /** `external_user_link.invitation_expires_at`, ISO 8601 with an offset. */
  expiresAt: string
}

// ------------------------------------------------------------------ P1-T09: A-13

/**
 * User administration (A-13, spec §2.5 and §4). One service over the whole `/users`
 * surface, because that is one endpoint table and one screen; the EXTERNAL half of the
 * lifecycle is delegated to `ExternalUserService` below rather than duplicated, so the
 * realm law and the re-verification clock each have exactly one home.
 *
 * Every mutation carries a `reason` in its payload and refuses without one (422
 * `ReasonRequired`, §5.8). The audit event is written in the same transaction as the
 * change with `entity_type = 'user_account'`, which is also the `entity` half of the
 * `iam.user_account.*` permission the audit writer's sensitivity lookup keys on.
 */
export interface UserAdminService {
  /**
   * `GET /users?realm=&status=`. `total_row_count` spans the whole filtered set, never
   * the page (INV-9). `viewerId` is the session's account id and decides `is_self` on
   * each row — the server tells the UI which row is the caller's, because the UI does
   * not reliably know and a wrong guess either hides a row an admin may edit or offers
   * him a form the API will reject.
   */
  list(query: UsersQuery, viewerId: string): Promise<{
    rows: UserRow[]
    total_row_count: number
    totals: UserListTotals
  }>

  /**
   * `POST /users/invite`. Creates `user_account(status = 'invited')` with the dated role
   * grants and data scopes from the payload; an external invite additionally creates
   * `external_user_link` with the hashed token and `reverify_due_at = NULL` — an invited
   * rep has an invitation, not yet a clock. Enforces the realm law (see the file note)
   * and delegates the external branch to `ExternalUserService.invite`.
   */
  invite(input: InviteUserInput, by: string): Promise<InvitationIssued>

  /**
   * `POST /users/{id}/link-person` — bind (or rebind) an EXISTING
   * `employee_self_service` account to the person S-1 scopes it to. Sensitive: the
   * link IS the scope, so `reason` is required (§5.8, PD-44) and the audit event
   * carries the before/after `person_id` in the same transaction. Refuses a non-ESS
   * account (422), a person that does not resolve within the caller's legal entity
   * (422 ValidationFailed, PD-192 — the same answer for an unknown id and a foreign
   * one), a person who already has a live ESS login (409 `EssPersonAlreadyLinked`),
   * and an unknown ACCOUNT id (404).
   */
  linkPerson(
    userAccountId: string,
    input: LinkUserPersonInput,
    actor: Principal,
  ): Promise<UserRow>

  /**
   * `POST /users/{id}/resend-invitation`, only while `status = 'invited'` (422
   * `InvitationNotPending` otherwise): mints a fresh token, overwriting the same
   * `invitation_token_hash`/`invitation_expires_at` columns `invite()` set — the
   * previous link stops working. The plaintext token is never stored, so this is the
   * only way an admin gets a link back once the invite dialog has closed. Delegates the
   * external branch to `ExternalUserService.resendInvitation`.
   */
  resendInvitation(userAccountId: string, by: string): Promise<InvitationIssued>

  /**
   * `POST /users/{id}/accept-invitation` — PUBLIC. The token is the whole
   * authentication: the account has no password until this call sets one (argon2), and
   * the row moves to `status = 'active'`. For an external account this delegates to
   * `ExternalUserService.accept`, which starts the clock.
   *
   * The token store is `user_account.invitation_token_hash` / `invitation_expires_at`,
   * where migration 0107 moved it (PD-37): 0105 had put the columns on
   * `external_user_link`, which left a STAFF invitation nowhere to keep its token and
   * this endpoint unimplementable for half the accounts it serves. One mechanism, both
   * realms, beside `status = 'invited'` and a null password hash.
   */
  acceptInvitation(userAccountId: string, input: AcceptInvitationInput): Promise<UserRow>

  /**
   * `POST /users/{id}/deactivate {reason}`. Archival, not deletion (INV-10): the row
   * stays, `status = 'deactivated'` and the three `deactivated_*` columns are set
   * together — `user_account_deactivation_is_reasoned` says the same thing the schema
   * does. Live sessions are revoked in the SAME transaction, so the change takes effect
   * now rather than when a cookie would have expired (PD-3).
   */
  deactivate(userAccountId: string, input: DeactivateUserInput, by: string): Promise<UserRow>

  /**
   * `POST /users/{id}/reactivate {reason}` — the way back. Only a `deactivated` account
   * qualifies (422 `ValidationFailed` otherwise), and an OFFBOARDED client rep never
   * does: §5.8's lifecycle re-invites, it does not resurrect. Restores `active`, or
   * `invited` when the account never set a password (the invitation is then re-issued
   * through `resendInvitation`). The `deactivated_*` columns are cleared — the audit
   * event (`action = activate`, before/after) is where the history lives (INV-10).
   */
  reactivate(userAccountId: string, input: ReactivateUserInput, by: string): Promise<UserRow>

  /** `POST /users/{id}/reverify` — the external clock; delegates to `ExternalUserService`. */
  reverify(
    userAccountId: string,
    input: ReverifyUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow>

  /** `POST /users/{id}/offboard {reason}` — delegates to `ExternalUserService`. */
  offboard(
    userAccountId: string,
    input: OffboardUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow>

  /**
   * `PUT /users/{id}/roles` — the COMPLETE dated grant set, not a delta, so the audit
   * event's before/after can be read without replaying a history. 409 `SelfGrant`
   * when `userAccountId === actor.userAccountId`, whatever permissions the actor holds.
   * A grant that overlaps a live one for the same role is the gist EXCLUDE's 23P01,
   * surfaced as a 409 naming the overlapping row rather than as a 500.
   */
  setRoles(userAccountId: string, input: SetUserRolesInput, actor: Principal): Promise<UserRow>

  /**
   * `PUT /users/{id}/scopes` — the complete dated `data_scope` set. Same self-edit
   * refusal: widening what you can see yourself is the grant nobody may write.
   */
  setScopes(userAccountId: string, input: SetUserScopesInput, actor: Principal): Promise<UserRow>

  /** `GET /roles/{id}/field-visibility` — the role's whole matrix, as A-13 edits it. */
  fieldVisibility(roleId: string): Promise<FieldVisibilityRow[]>
  fieldVisibilityPage(
    roleId: string,
    page: { page: number; limit: number; offset: number },
  ): Promise<{
    rows: FieldVisibilityRow[]
    total_row_count: number
    totals: Record<string, never>
  }>

  /**
   * `PUT /roles/{id}/field-visibility` — the whole matrix in one payload. Unmasking a
   * column is the change nobody should make silently, so it is sensitive like the rest;
   * the projection it feeds is `project()` in './index.js', server-side, and the UI only
   * ever reflects it.
   */
  setFieldVisibility(
    roleId: string,
    input: SetFieldVisibilityInput,
    by: string,
  ): Promise<FieldVisibilityRow[]>
}

// ------------------------------------------------------- P1-T09: the client rep

/**
 * The §5.8 client-rep lifecycle: invite → accept → reverify → lapse → offboard, plus
 * the commercial-contract cascade. `ExternalRepRow` is the A-18 reps tab's row, and its
 * `days_to_due` is computed HERE from `clock.now()` in Asia/Amman (INV-9) — a browser in
 * another timezone must not be what decides whether an account lapsed today, because the
 * job that acts on it counts in Amman and a KPI that disagrees with it is a KPI nobody
 * trusts twice.
 */
export interface ExternalUserService {
  /** A-18's reps tab, across clients unless `clientId` narrows it. */
  list(filter: {
    clientId?: string
    page?: { limit: number; offset: number }
  }): Promise<{ rows: ExternalRepRow[]; total_row_count: number; totals: ExternalUserListTotals }>

  /**
   * The external branch of `POST /users/invite`. REQUIRES `client_id`: an external
   * identity with no client is one whose data scope resolves to nothing in particular,
   * which is a portal login seeing rows nobody decided it should see. Copies
   * `commercial_contract.external_reverify_days` onto `external_user_link.
   * reverify_interval_days` at invitation time rather than reading it live, so
   * shortening the cadence later does not retroactively suspend reps verified under the
   * old one.
   */
  invite(input: InviteUserInput, by: string): Promise<InvitationIssued>

  /**
   * `POST /users/{id}/resend-invitation`, only while `status = 'invited'` (422
   * `InvitationNotPending` otherwise): mints a fresh one-time token and overwrites
   * `user_account.invitation_token_hash`/`invitation_expires_at` — there is one such
   * column per account, so the previous link stops working the moment this runs. The
   * plaintext was never stored in the first place (`invite()`'s own comment), which is
   * why this exists at all: it is the only way to get a link back once the invite
   * dialog has closed. Same client-ownership gate as `invite`/`reverify`/`offboard` — a
   * client's own external admin may resend only its own reps' invitations.
   */
  resendInvitation(userAccountId: string, by: string): Promise<InvitationIssued>

  /**
   * Accepting sets the password, `status = 'active'`, `verified_at = clock.now()` and
   * `reverify_due_at = clock.now() + reverify_interval_days` — the contract's cadence,
   * as copied at invitation time. This is where the clock starts.
   */
  accept(userAccountId: string, input: AcceptInvitationInput): Promise<ExternalRepRow>

  /**
   * `POST /users/{id}/reverify`, by the sponsor or the Tajwal commercial owner: the
   * sponsor says the person still works there, `verified_at` moves to now and
   * `reverify_due_at` advances by the interval. Deliberately takes no `reason` —
   * re-verification is the routine act that keeps an account alive, and demanding prose
   * for the routine act is how a control becomes a formality; who confirmed and when is
   * the fact anyone will ask for, and that is the audit event.
   *
   * `actor` rather than an id because the authority is a realm question: a rep may not
   * reverify himself.
   */
  reverify(
    userAccountId: string,
    input: ReverifyUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow>

  /**
   * `POST /users/{id}/offboard {reason}` — available to the CLIENT's own delegated admin
   * as well as to Tajwal, which is why `actor` is a `Principal`: an external principal
   * scoped to this client is allowed here and nowhere else in this file. Waiting for
   * Tajwal to notice that somebody left the client is the exact failure §5.8 exists to
   * prevent. Sets `offboarded_at` / `offboarded_reason` / `offboarded_by`, deactivates
   * the account and revokes its sessions in one transaction.
   */
  offboard(
    userAccountId: string,
    input: OffboardUserInput,
    actor: Principal,
  ): Promise<ExternalRepRow>

  /**
   * The commercial-contract cascade, IN THE CALLER'S TRANSACTION. `tx` is the first
   * parameter and not an optional convenience precisely because spec §2.5 says the
   * suspension happens "in the same transaction as the status change": when the org
   * module (P1-T03) back-dates `commercial_contract.valid_to`, a commit that lands the
   * expiry without the suspensions leaves live portal logins on a contract that has
   * ended, and nothing would ever go back and fix them. The daily job below opens its
   * own transaction per contract and calls this same function, so there is one
   * implementation of the rule and not two.
   *
   * Only reps whose LAST live contract with that client this was are suspended: a client
   * with a second live contract keeps its representatives.
   */
  cascadeContractExpiry(
    tx: Tx,
    commercialContractId: string,
    by: string,
  ): Promise<ContractExpiryCascade>
}

// ---------------------------------------------------------- P1-T09: delegations

/**
 * FR-WFL-2 delegations: CRUD ONLY. Nothing in phase 1 consults a delegation — PHASE 6
 * puts it on the approval action so the record shows who acted FOR whom, because cover
 * for a holiday must not read afterwards as the covering manager having approved his own
 * site. There is deliberately no `effectiveApproverFor()` or `isDelegatedTo()` here: a
 * consulting method declared now is a method some phase-1 caller will quietly start
 * trusting before the approval path that honours it exists.
 *
 * `to_date` is mandatory (`delegation` has it NOT NULL) and the range is INCLUSIVE at
 * both ends — a delegation is a span of working days a human types, not the half-open
 * `[valid_from, valid_to)` version interval of the dated grant tables.
 */
export interface DelegationService {
  /** `GET /delegations?scope=` — A-18's second tab, read-only with a "phase 6" callout. */
  list(query: DelegationsQuery): Promise<{
    rows: DelegationRow[]
    total_row_count: number
    totals: DelegationListTotals
  }>

  /** `POST /delegations`. Sensitive: the audit reads better than the dates ever will. */
  create(input: CreateDelegationInput, by: string): Promise<DelegationRow>

  /**
   * `POST /delegations/{id}/revoke {reason}`. Archival like every other withdrawal here:
   * `revoked_at` / `revoked_by` / `revoked_reason` are set and the row stays, because a
   * delegation that was used and then deleted is an approval nobody can account for.
   */
  revoke(id: string, input: RevokeDelegationInput, by: string): Promise<DelegationRow>
}

// -------------------------------------------------------- P1-T09: scheduled jobs

/** What one contract's cascade did. Empty `suspended` is a healthy, ordinary answer. */
export type ContractExpiryCascade = {
  commercialContractId: string
  clientId: string
  /** `user_account.id`s moved to `suspended`, each with its own audit event. */
  suspended: string[]
}

/**
 * The lapse run's report, shaped like `runPartitionMaintenance()`'s: operations reads
 * the list, and an empty one is the healthy answer rather than a silent one.
 */
export type ExternalReverifyLapse = {
  /** The business date the run compared against, in Asia/Amman (`today(clock.now())`). */
  asOf: BusinessDate
  /** Accounts moved `active` → `suspended` because their due date had passed. */
  suspended: string[]
}

export type ContractExpiryCascadeRun = {
  asOf: BusinessDate
  /** One entry per commercial contract that expired on or before `asOf`. */
  cascades: ContractExpiryCascade[]
}

/** Both jobs take the clock and nothing else; see `Clock` for why it is a parameter. */
export type JobDeps = { clock: Clock }

/**
 * The pg-boss queue names and cron expressions, re-exported from the schedule module
 * that registers them (`platform/jobs/external-lifecycle.schedule.ts`) so that the
 * queue name a worker is registered under and the queue name a spec asserts on can
 * never be two strings. The schedule is half the control: a lapse job that exists and
 * is never registered suspends nobody.
 */
export {
  CONTRACT_EXPIRY_CASCADE_CRON,
  CONTRACT_EXPIRY_CASCADE_QUEUE,
  EXTERNAL_REVERIFY_LAPSE_CRON,
  EXTERNAL_REVERIFY_LAPSE_QUEUE,
} from '../../platform/jobs/external-lifecycle.schedule.js'

// ------------------------------------------------------------------ factories
//
// The bodies live beside this file, one module per service, and are re-exported here so
// that the gate specs and every caller keep importing ONE module — the same thing
// `kernel/rules/index.ts` does with its four `*.factories.ts`. The split is what let
// P1-T09 land without touching a line of phase 0's `./index.js`, which the session
// guard loads on every request in the system.

export function createUserAdminService(deps: {
  external: ExternalUserService
}): UserAdminService {
  return createUserAdminServiceImpl(deps)
}

export function createExternalUserService(deps: JobDeps): ExternalUserService {
  return createExternalUserServiceImpl(deps)
}

export function createDelegationService(): DelegationService {
  return createDelegationServiceImpl()
}

/**
 * The two scheduled job bodies and their registration, from `platform/jobs` — the
 * directory `runPartitionMaintenance` established for exactly this. Both take the clock
 * and nothing else; see `Clock` above for why it is a parameter rather than a global.
 */
export {
  runContractExpiryCascade,
  runExternalReverifyLapse,
} from '../../platform/jobs/external-lifecycle.js'
export { registerExternalLifecycleJobs } from '../../platform/jobs/external-lifecycle.schedule.js'
