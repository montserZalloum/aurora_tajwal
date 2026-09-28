/**
 * User administration (A-13), the external-user lifecycle (A-18's reps tab) and
 * delegations. PRD §3.2.9, §5.8 and §7.3; phase-1 spec §1.5, §2.5 and §4's users and
 * delegations rows; migrations 0005_iam.sql and 0105_iam_completion.sql.
 *
 * ## The realm law is the reason this file exists
 *
 * `realm = 'external'` REQUIRES a `client_id`; `realm = 'staff'` REFUSES one (spec §2.5).
 * It is deliberately not a CHECK: phase 0 seeded U-171 («ممثل العميل») at a time when
 * `client` did not exist, so a constraint added now would be false of a seeded row —
 * and a constraint that is true of new rows and false of old ones is one somebody
 * validates in a year and cannot fix (0105_iam_completion.sql says so at length). The
 * law therefore lives on the invite path: here, in the service, and pinned by
 * `gates/p1/external-lifecycle.spec.ts`. An external identity with no client is an
 * identity whose data scope resolves to nothing in particular, which is a portal login
 * that can see rows nobody decided it should see.
 *
 * ## The clock on an external account
 *
 * A client representative is an employee of the CLIENT, not of Tajwal (§5.8), so no HR
 * event in this system will ever deactivate him: an ex-employee of the client keeps
 * approving attendance sheets indefinitely and neither side notices, because on
 * Tajwal's side nothing happened and on the client's side the account is invisible. So
 * the account carries a re-verification date, a sponsor advances it, and SILENCE
 * DEACTIVATES — `reverify_due_at` passing suspends the account rather than extending
 * it. The reps tab's days-to-due KPI is that clock made visible, and it is computed
 * server-side (INV-9): a browser in another timezone must not be what decides whether
 * an account lapsed today or tomorrow.
 *
 * ## Everything here is sensitive
 *
 * §5.8 marks role, scope and visibility changes, deactivation, offboarding and
 * delegation revocation `is_sensitive`: `reason` is part of the payload and the API
 * answers 422 `ReasonRequired` without one. `reasonText` (min 3) is the floor —
 * "mandatory" has to mean more than a non-empty string, or it becomes «تعديل».
 *
 * Two rules are deliberately NOT modelled as schema rules, because modelling them
 * badly would hide them:
 *
 *   - **A user may not edit their own roles.** The service raises 409 `SelfGrant`
 *     (spec §2.5 and §4). The check needs the session's account id, which no payload
 *     carries, so no `superRefine` can ever see it. `userRowSchema.is_self` is the
 *     server telling the UI to render that row read-only; the UI must not decide it.
 *   - **One live grant of a role per account.** `user_role_no_overlap` — a gist
 *     EXCLUDE over `daterange(valid_from, valid_to, '[)')` — is the truth. The overlap
 *     checks below only catch a payload that contradicts ITSELF, which is worth a
 *     per-field 422 rather than a 23P01 the form cannot bind to an input.
 *
 * The read rows carry no credential state: no password hash, no failed-login count, no
 * lock expiry (PD-27). Phase 0's `user.controller.ts` already refuses to select them,
 * and a directory is not the place to publish who is locked out.
 */

import { z } from 'zod'
import { REALMS } from './auth.js'
import { pageQuerySchema } from './pagination.js'
import {
  code,
  dateString,
  id,
  nameAr,
  nameEn,
  reasonText,
  validitySchema,
  type Validity,
} from './common.js'

/** `user_account.login`: the account name within its realm, UNIQUE (realm, login). */
const loginName = z.string().min(1).max(120)

/** `user_account.display_name`: NOT NULL, and the only name a users list can show. */
const displayName = z.string().min(1).max(200)

/** Where the invitation link and the lapse warning go. `external_user_link.contact_email`. */
const contactEmail = z.email().max(200)

/**
 * The system role an employee's own self-service login holds (`employee_self_service`,
 * seeded from the authorisation matrix; spec §2.10). Named here because BOTH the API and
 * A-13 must recognise that one role by CODE and treat it differently from an ordinary
 * staff role: an ESS account is bound to exactly one person (`user_account.person_id`),
 * which is what S-1 scopes every read to — an ESS account with no person is a portal
 * login with nothing to show.
 */
export const ESS_ROLE_CODE = 'employee_self_service'

/** A TIMESTAMPTZ on the wire: ISO 8601 with an offset. Business DATES use `dateString`. */
const isoTimestamp = z.iso.datetime({ offset: true })

/** `user_account.status` — the CHECK in 0005_iam.sql, in the order it lists them. */
export const USER_STATUSES = ['invited', 'active', 'suspended', 'deactivated'] as const
export type UserStatus = (typeof USER_STATUSES)[number]

/**
 * `data_scope.scope_kind` — the CHECK in 0005_iam.sql, matched exactly. A scope answers
 * WHICH ROWS a user may see and is applied as a mandatory predicate in the repository
 * layer, server-side, never as a UI filter (spec §2.8).
 */
export const SCOPE_KINDS = [
  'legal_entity',
  'client',
  'site',
  'department',
  'work_package',
] as const
export type ScopeKind = (typeof SCOPE_KINDS)[number]

/**
 * `field_visibility.visibility` — the CHECK in 0005_iam.sql, verified against it. A scope
 * answers which rows; this answers WHICH COLUMNS. `masked` becomes a bullet string with
 * metadata and `hidden` removes the key entirely, so the client never holds a value it
 * may not show; enforced by server-side projection, which the UI reflects and never
 * implements (PRD §7.3).
 */
export const FIELD_VISIBILITIES = ['visible', 'masked', 'hidden'] as const
export type FieldVisibility = (typeof FIELD_VISIBILITIES)[number]

/** A data-scope target: the kind, and the id of the row of that kind. */
export const scopeRefSchema = z.object({
  scope_kind: z.enum(SCOPE_KINDS),
  scope_ref: id,
})
export type ScopeRef = z.infer<typeof scopeRefSchema>

/**
 * A dated role grant, half-open `[valid_from, valid_to)` with `valid_to: null` meaning
 * open-ended — the shape `user_role_valid_range` and the gist EXCLUDE both read. The
 * point of dating it is that the grant EXPIRES; it is not revoked by somebody
 * remembering to revoke it (0005_iam.sql's opening note).
 */
export const roleGrantSchema = z.object({
  role_id: id,
  ...validitySchema.shape,
})
export type RoleGrant = z.infer<typeof roleGrantSchema>

/** A dated data scope: the supervisor covering another site for a month, with an end date. */
export const dataScopeGrantSchema = z.object({
  ...scopeRefSchema.shape,
  ...validitySchema.shape,
})
export type DataScopeGrant = z.infer<typeof dataScopeGrantSchema>

/** Half-open `[from, to)` overlap, `valid_to: null` = open-ended. `yyyy-MM-dd` sorts as text. */
const overlaps = (a: Validity, b: Validity): boolean =>
  (b.valid_to === null || a.valid_from < b.valid_to) &&
  (a.valid_to === null || b.valid_from < a.valid_to)

/**
 * One cell of a role's matrix. `entity` and `field` are the serialiser's own names
 * (`person`, `ss_registered_wage`), so they are `code` rather than free text: the matrix
 * is generated against real columns by `api/test/authz/matrix.ts`, and a row naming a
 * column that does not exist is a matrix with a hole in it reporting itself complete.
 */
export const fieldVisibilityRowSchema = z.object({
  entity: code,
  field: code,
  visibility: z.enum(FIELD_VISIBILITIES),
})
export type FieldVisibilityRow = z.infer<typeof fieldVisibilityRowSchema>

/**
 * `POST /users/invite` (spec §2.5). Creates `user_account(status = 'invited')` and, in the
 * external realm, `external_user_link` with a hashed one-time token (72 h) and
 * `reverify_due_at = NULL` until the first verification.
 *
 * The `superRefine` IS the realm law. Both halves matter and for different reasons:
 * external without a client is an account with no scope anchor, and staff WITH a client
 * is the quiet one — it reads like a harmless narrowing and is in fact an internal
 * account that a later scope join will treat as a customer's.
 */
export const inviteUserSchema = z
  .object({
    realm: z.enum(REALMS),
    /** Required for `external`, refused for `staff`. Omitted — or null — on a staff invite. */
    client_id: id.nullable().optional(),
    login: loginName,
    display_name: displayName,
    contact_email: contactEmail,
    /**
     * `external_user_link.sponsor_user_id` (0604, phase 6): the STAFF commercial owner
     * who vouches for this account and receives the `invitation`/`reverification_due`/
     * `reverification_lapsed` notifications (spec §2.9, §2.11). External-realm only,
     * same shape as `client_id` — a staff invite carrying one is the same "quiet"
     * mistake `client_id` guards against, one module over.
     */
    sponsor_user_id: id.nullable().optional(),
    /**
     * `user_account.person_id`: the employee an ESS account belongs to. Required when
     * the invite carries `employee_self_service` (an ESS login with no person shows
     * nothing at S-1), refused for every other role and for `external` — a client rep
     * is an employee of the CLIENT, not a person in this register (§5.8). The
     * role-aware half of the law needs the role CODES, which no schema sees; the
     * service enforces it and this only keeps the link off the external realm.
     */
    person_id: id.nullable().optional(),
    /** Role ids; the service dates the grants from the invitation. `PUT …/roles` redates them. */
    roles: z.array(id),
    /** Scopes, dated the same way. May be empty — `PUT …/scopes` is the maintenance path. */
    scopes: z.array(scopeRefSchema),
  })
  .superRefine((invite, ctx) => {
    const clientId = invite.client_id ?? null
    if (invite.realm === 'external' && clientId === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'an external account belongs to a client: client_id is required',
        path: ['client_id'],
      })
    }
    if (invite.realm === 'staff' && clientId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'a staff account is not scoped to one client: client_id is not accepted',
        path: ['client_id'],
      })
    }
    const sponsorUserId = invite.sponsor_user_id ?? null
    if (invite.realm === 'staff' && sponsorUserId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'a staff account has no external sponsor: sponsor_user_id is not accepted',
        path: ['sponsor_user_id'],
      })
    }
    if (invite.realm === 'external' && (invite.person_id ?? null) !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'a client representative is not a person of this register: person_id is not accepted',
        path: ['person_id'],
      })
    }
  })
export type InviteUserInput = z.infer<typeof inviteUserSchema>

/**
 * `POST /users/{id}/link-person` — bind (or rebind) an EXISTING
 * `employee_self_service` account to a person. `person_id` is the person the login
 * belongs to; `reason` is required because the link IS the scope: it decides which
 * person's attendance, payslip, advances and leave the login can read, so moving it is
 * a change nobody should make silently (§5.8, PD-44). The service refuses a non-ESS
 * account, a person outside the caller's legal entity, and a person who already has a
 * live ESS login.
 */
export const linkUserPersonSchema = z.object({
  person_id: id,
  reason: reasonText,
})
export type LinkUserPersonInput = z.infer<typeof linkUserPersonSchema>

/**
 * `POST /users/{id}/accept-invitation` — PUBLIC, and the token is the whole
 * authentication: the account has no password yet. Only the token's HASH is stored
 * (0105_iam_completion.sql), because an invitation table that holds live tokens is a
 * table whose backup grants access. Accepting sets the password, `status = 'active'`,
 * `verified_at = now` and `reverify_due_at = now + reverify_interval_days`.
 */
export const acceptInvitationSchema = z.object({
  /** The one-time token from the emailed link; it expires 72 h after the invitation. */
  token: z.string().min(1).max(200),
  /** argon2 hashes it server-side. Length only: composition rules are what produce Passw0rd!. */
  password: z.string().min(12).max(512),
})
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>

/**
 * `POST /users/{id}/reverify`, by the sponsor or the Tajwal commercial owner: `verified_at
 * = now` and `reverify_due_at` advanced by `reverify_interval_days` — the interval COPIED
 * onto the link at invitation time rather than read live off the commercial contract, so
 * shortening the cadence does not retroactively suspend reps verified under the old one.
 *
 * No `reason`, deliberately: re-verification is the routine act that keeps an account
 * alive, and demanding prose for the routine act is how a control becomes a formality.
 * The audit event records who confirmed and when, which is the thing anyone will ask.
 */
export const reverifyUserSchema = z.object({
  /** Refreshes `external_user_link.sponsor_contact` when the person who vouches has changed. */
  sponsor_contact: z.string().min(1).max(200).nullable().default(null),
})
export type ReverifyUserInput = z.infer<typeof reverifyUserSchema>

/**
 * `POST /users/{id}/deactivate {reason}`. Archival, not deletion (INV-10): the row stays
 * and the status changes, and `user_account_deactivation_is_reasoned` refuses the row
 * without a reason — so the CHECK and this schema say the same thing rather than one of
 * them being the real rule. Sessions are revoked in the same transaction.
 */
export const deactivateUserSchema = z.object({
  reason: reasonText,
})
export type DeactivateUserInput = z.infer<typeof deactivateUserSchema>

/**
 * `POST /users/{id}/reactivate {reason}` — the way back from `deactivated`. Archival
 * (INV-10) cuts both ways: a row that was kept can be restored, and a restoration widens
 * what somebody can reach, so it is as reasoned as the deactivation was (PD-44). Only a
 * `deactivated` account qualifies (422 otherwise), and an offboarded client rep never
 * does — §5.8's lifecycle re-invites, it does not resurrect.
 */
export const reactivateUserSchema = z.object({
  reason: reasonText,
})
export type ReactivateUserInput = z.infer<typeof reactivateUserSchema>

/**
 * `POST /users/{id}/offboard {reason, side}` — the external counterpart, available to the
 * CLIENT's own delegated admin as well as to Tajwal, because waiting for Tajwal to notice
 * that somebody left the client is the exact failure §5.8 exists to prevent. Sets
 * `offboarded_at`, `offboarded_reason` (`external_user_link_offboarding_has_reason`) and
 * `offboarded_side` (`external_user_link_offboarding_has_side`, 0608) and deactivates the
 * account.
 *
 * The same shape as deactivate today, kept as its own schema because they are different
 * authorities over different lifecycles and will not stay identical.
 *
 * `side` is OPTIONAL here rather than required, even though every NEW caller should send
 * it: `kernel/iam/phase1.ts`'s `ExternalUserService.offboard`/`UserAdminService.offboard`
 * (both out of this task's file set) type their `input` parameter as `OffboardUserInput`
 * directly, and `gates/p1/external-lifecycle.spec.ts` (untouchable — P6-T02's file, kept
 * green) calls the SERVICE with a bare `{ reason }` literal three times. Making `side`
 * required would fail `pnpm -C api typecheck` on that file. The service defaults a
 * missing `side` to `'tajwal'` at the call site instead (`external.service.ts`).
 */
export const offboardUserSchema = z.object({
  reason: reasonText,
  side: z.enum(['tajwal', 'client']).optional(),
})
export type OffboardUserInput = z.infer<typeof offboardUserSchema>

/**
 * `PUT /users/{id}/roles` — the complete dated grant set, not a delta. A PUT of the whole
 * set is what makes the "before" and "after" of the audit event mean something; a delta
 * API produces an audit trail that has to be replayed to be read.
 *
 * The refinements mirror `user_role_valid_range` and `user_role_no_overlap` so a payload
 * that contradicts itself fails per field instead of as a constraint violation. They
 * cannot see the grants ALREADY in the database, and they cannot see the session, so
 * neither the cross-payload overlap nor 409 `SelfGrant` is decided here.
 */
export const setUserRolesSchema = z
  .object({
    grants: z.array(roleGrantSchema),
    /** Sensitive (§5.8): a role change with no reason is a 422 `ReasonRequired`. */
    reason: reasonText,
  })
  .superRefine((payload, ctx) => {
    payload.grants.forEach((grant, index) => {
      if (grant.valid_to !== null && grant.valid_to <= grant.valid_from) {
        ctx.addIssue({
          code: 'custom',
          message: 'valid_to must fall after valid_from',
          path: ['grants', index, 'valid_to'],
        })
      }
      const clashes = payload.grants
        .slice(0, index)
        .some((earlier) => earlier.role_id === grant.role_id && overlaps(earlier, grant))
      if (clashes) {
        ctx.addIssue({
          code: 'custom',
          message: `role ${grant.role_id} is granted twice over dates that overlap`,
          path: ['grants', index, 'valid_from'],
        })
      }
    })
  })
export type SetUserRolesInput = z.infer<typeof setUserRolesSchema>

/**
 * `PUT /users/{id}/scopes` — the complete dated scope set, same reasoning as the roles
 * PUT, and the same half-open ranges. `data_scope_no_overlap` keys on
 * (account, scope_kind, scope_ref), so that is the tuple the self-consistency check uses.
 */
export const setUserScopesSchema = z
  .object({
    scopes: z.array(dataScopeGrantSchema),
    /** Sensitive (§5.8): widening what somebody can see is a reasoned act. */
    reason: reasonText,
  })
  .superRefine((payload, ctx) => {
    payload.scopes.forEach((scope, index) => {
      if (scope.valid_to !== null && scope.valid_to <= scope.valid_from) {
        ctx.addIssue({
          code: 'custom',
          message: 'valid_to must fall after valid_from',
          path: ['scopes', index, 'valid_to'],
        })
      }
      const clashes = payload.scopes
        .slice(0, index)
        .some(
          (earlier) =>
            earlier.scope_kind === scope.scope_kind &&
            earlier.scope_ref === scope.scope_ref &&
            overlaps(earlier, scope),
        )
      if (clashes) {
        ctx.addIssue({
          code: 'custom',
          message: `${scope.scope_kind} ${scope.scope_ref} is granted twice over overlapping dates`,
          path: ['scopes', index, 'valid_from'],
        })
      }
    })
  })
export type SetUserScopesInput = z.infer<typeof setUserScopesSchema>

/**
 * `PUT /roles/{id}/field-visibility` — the role's whole matrix in one payload (the role id
 * is in the path, which is why no row repeats it). Sent whole for the audit reason above,
 * and because the fields section of A-13 is a grid the user edits as a grid.
 *
 * The duplicate check mirrors the primary key (role_id, entity, field): two rows for the
 * same column would otherwise resolve by insertion order, which is how `salary` ends up
 * `visible` for a role somebody explicitly set to `masked`.
 */
export const setFieldVisibilitySchema = z
  .object({
    rows: z.array(fieldVisibilityRowSchema).min(1),
    /** Sensitive (§5.8): unmasking a column is the change nobody should make silently. */
    reason: reasonText,
  })
  .superRefine((payload, ctx) => {
    payload.rows.forEach((row, index) => {
      const duplicated = payload.rows
        .slice(0, index)
        .some((earlier) => earlier.entity === row.entity && earlier.field === row.field)
      if (duplicated) {
        ctx.addIssue({
          code: 'custom',
          message: `${row.entity}.${row.field} is listed twice`,
          path: ['rows', index, 'visibility'],
        })
      }
    })
  })
export type SetFieldVisibilityInput = z.infer<typeof setFieldVisibilitySchema>

/**
 * `POST /delegations` (FR-WFL-2). "Rotating and dual approvers" is a stated requirement
 * that v1.0 gave no mechanism at all; a delegation is DATED, SCOPED and LOGGED, and phase
 * 6 will put it on the approval action so the record shows who acted FOR whom — cover for
 * a holiday must not read afterwards as the covering manager having approved his own
 * site. Phase 1 builds the table and its CRUD; nothing consults it yet.
 *
 * `to_date` is REQUIRED, unlike every other upper bound in this file. An open-ended
 * delegation is exactly the thing that outlives its reason: cover for one week that
 * nobody closes becomes a second person permanently approving somebody else's site. The
 * range is INCLUSIVE at both ends (`delegation_range`: `from_date <= to_date`), not the
 * half-open `[valid_from, valid_to)` of the dated grant tables — a delegation is a span
 * of working days a human types, not a version interval.
 */
export const createDelegationSchema = z
  .object({
    from_user_id: id,
    to_user_id: id,
    /** What the delegation covers, shaped like a `data_scope.scope_ref`. */
    scope_ref: id,
    /** NULL covers every station in `scope_ref`. A plain column until phase 6's FK. */
    station_id: id.nullable().default(null),
    from_date: dateString,
    to_date: dateString,
    /** Sensitive (§5.8), and the audit reads better than the dates: "annual leave, 12 days". */
    reason: reasonText,
  })
  .superRefine((delegation, ctx) => {
    if (delegation.from_user_id === delegation.to_user_id) {
      ctx.addIssue({
        code: 'custom',
        message: 'a delegation to oneself delegates nothing (delegation_not_to_self)',
        path: ['to_user_id'],
      })
    }
    if (delegation.to_date < delegation.from_date) {
      ctx.addIssue({
        code: 'custom',
        message: 'to_date must not fall before from_date',
        path: ['to_date'],
      })
    }
  })
export type CreateDelegationInput = z.infer<typeof createDelegationSchema>

/**
 * `POST /delegations/{id}/revoke {reason}`. Revocation is archival like every other
 * withdrawal here: `revoked_at`, `revoked_by` and `revoked_reason` are set and the row
 * stays, because a delegation that was used and then deleted is an approval nobody can
 * account for. `delegation_revocation_has_reason` enforces the pairing in the database.
 */
export const revokeDelegationSchema = z.object({
  reason: reasonText,
})
export type RevokeDelegationInput = z.infer<typeof revokeDelegationSchema>

/** `GET /users?realm=&status=` (spec §4). Both filters optional; neither has a default. */
export const usersQuerySchema = z.strictObject({
  realm: z.enum(REALMS).optional(),
  status: z.enum(USER_STATUSES).optional(),
  ...pageQuerySchema.shape,
})
export type UsersQuery = z.infer<typeof usersQuerySchema>

/** `GET /users/external?client=` — A-18's reps tab. */
export const externalUsersQuerySchema = z.strictObject({
  client: id.optional(),
  ...pageQuerySchema.shape,
})
export type ExternalUsersQuery = z.infer<typeof externalUsersQuerySchema>

/** `GET /roles?realm=` — A-13's role catalogue. */
export const rolesQuerySchema = z.strictObject({
  realm: z.enum(REALMS).optional(),
  ...pageQuerySchema.shape,
})
export type RolesQuery = z.infer<typeof rolesQuerySchema>

/** `GET /roles/{id}/field-visibility`. */
export const fieldVisibilityQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type FieldVisibilityQuery = z.infer<typeof fieldVisibilityQuerySchema>

/** `GET /delegations?scope=` — the read-only list on A-18's second tab. */
export const delegationsQuerySchema = z.strictObject({
  scope: id.optional(),
  ...pageQuerySchema.shape,
})
export type DelegationsQuery = z.infer<typeof delegationsQuerySchema>

/**
 * When a grant was taken back, if it was (0110): a withdrawn grant is never deleted
 * (INV-10) and its dates keep saying what was granted, so the dates alone cannot tell a
 * grant withdrawn on the day it started — or before it started — from a live one. Every
 * reader of a LIVE grant filters on this; A-13 shows a withdrawn row as closed and does
 * NOT send it back in the next complete-set PUT, because a grant named again is granted
 * again (`users.admin.service.ts`, `setRoles`/`setScopes`).
 */
const withdrawnAt = isoTimestamp.nullable()

/** A grant as the users tab reads it back: the dates, plus the role's own identity. */
export const userRoleRowSchema = z.object({
  role_id: id,
  code,
  name_ar: nameAr,
  ...validitySchema.shape,
  withdrawn_at: withdrawnAt,
})
export type UserRoleRow = z.infer<typeof userRoleRowSchema>

/** A data scope as the users tab reads it back — the PUT's `dataScopeGrantSchema` plus
 *  `withdrawn_at`, which is the server's to say and not the caller's to send. */
export const dataScopeRowSchema = dataScopeGrantSchema.extend({
  withdrawn_at: withdrawnAt,
  /** The catalogue name the ref points at, so the directory shows «موقع عبدون» and not a ULID. */
  scope_label: nameAr.nullable().optional(),
})
export type DataScopeRow = z.infer<typeof dataScopeRowSchema>

/**
 * A role, as A-13's matrix tab lists them (`GET /roles`).
 *
 * `code` is the identity — PD-29 fixes that `Principal.roles` carries CODES, not ids,
 * because a trace or an audit row naming `payroll_accountant` is worth more than one
 * naming a ULID. `realm` is here because it is the FIRST authorisation dimension and not
 * a label on the role: a staff permission is refused to an external session before the
 * role is consulted at all, so a UI that lets an admin drag `external_client_rep` onto a
 * staff account is offering something the server will always refuse.
 *
 * `is_system` marks the seeded roles. They are not editable: the authorisation matrix is
 * the source of `role`, `permission` and `role_permission` (api/db/seed/access-control.ts),
 * so a role edited at runtime would be silently reverted by the next `pnpm db:seed`.
 */
export const roleRowSchema = z.object({
  id,
  code: z.string().min(1).max(60),
  name_ar: nameAr,
  name_en: nameEn,
  realm: z.enum(REALMS),
  is_system: z.boolean(),
  description: z.string().max(500).nullable().default(null),
  /** How many live accounts hold it — A-13 shows it so an unused role is visible as one. */
  user_count: z.int().nonnegative(),
})
export type RoleRow = z.infer<typeof roleRowSchema>

/**
 * A row of `GET /users` (A-13). Carries no `password_hash`, `failed_login_count` or
 * `locked_until` (PD-27): those are login-protocol internals, not directory fields, and
 * no role's `field_visibility` row was ever meant to be the thing standing between a
 * client and an account's credential state.
 */
export const userRowSchema = z.object({
  id,
  realm: z.enum(REALMS),
  login: loginName,
  display_name: displayName,
  status: z.enum(USER_STATUSES),
  legal_entity_id: id,
  /** The person this account belongs to, once there is one; the FK arrives in 0105. */
  person_id: id.nullable(),
  /**
   * The linked person's name and job number, joined for the A-13 row so the directory
   * shows «إبراهيم السعودي — 80228» and not a ULID. Null (or absent) when the account
   * is bound to no person; a client rep never has one.
   */
  person_name_ar: nameAr.nullable().optional(),
  person_master_job_number: z.string().max(60).nullable().optional(),
  /** Never null for `external`, always null for `staff` — the realm law, read back. */
  client_id: id.nullable(),
  /** Directory information rather than credential state: it answers "who is dormant". */
  last_login_at: isoTimestamp.nullable(),
  created_at: isoTimestamp,
  /**
   * The server saying "this row is you", so A-13 renders it read-only. Editing your own
   * roles is a 409 `SelfGrant`, and the UI must not work this out by comparing ids: it
   * does not reliably know the session's account id, and a wrong guess either blocks an
   * admin from a row he may edit or offers him a form the API will reject.
   */
  is_self: z.boolean(),
  roles: z.array(userRoleRowSchema),
  scopes: z.array(dataScopeRowSchema),
})
export type UserRow = z.infer<typeof userRowSchema>

/**
 * A row of the A-18 reps tab: the account joined to its `external_user_link`. Everything
 * on it exists to answer one question a human asks at a glance — is this person still
 * who the client says he is, and how long until we stop believing it.
 */
export const externalRepRowSchema = z.object({
  user_account_id: id,
  client_id: id,
  /** The client's own name; the tab lists reps across clients, so the row must say whose. */
  client_name_ar: nameAr,
  login: loginName,
  display_name: displayName,
  status: z.enum(USER_STATUSES),
  contact_email: contactEmail,
  /** The person at the client who vouches for this account. */
  sponsor_contact: z.string().max(200).nullable(),
  verified_at: isoTimestamp.nullable(),
  /** NULL until the first verification: an invited rep has an invitation, not yet a clock. */
  reverify_due_at: isoTimestamp.nullable(),
  /** Copied from `commercial_contract.external_reverify_days` at invitation time. */
  reverify_interval_days: z.int(),
  /**
   * Whole days from today (Asia/Amman) to `reverify_due_at`, computed SERVER-side:
   * negative means overdue and about to lapse, NULL means never verified. The browser
   * must not compute it — the lapse job's "today" is Amman's, and a KPI that disagrees
   * with the job that acts on it is a KPI nobody trusts twice.
   */
  days_to_due: z.int().nullable(),
  invited_by: id,
  invited_at: isoTimestamp,
  invitation_expires_at: isoTimestamp.nullable(),
  offboarded_at: isoTimestamp.nullable(),
  offboarded_reason: reasonText.nullable(),
})
export type ExternalRepRow = z.infer<typeof externalRepRowSchema>

/**
 * A row of `GET /delegations`. Read-only in phase 1, with a "phase 6" callout on the tab:
 * the rows are real and auditable now, and the approval path that honours them is later.
 * Both display names are on the row because "U-114 → U-131" is not a sentence anyone can
 * check, and the person checking is looking for a name he recognises.
 */
export const delegationRowSchema = z.object({
  id,
  from_user_id: id,
  from_display_name: displayName,
  to_user_id: id,
  to_display_name: displayName,
  scope_ref: id,
  scope_label: nameAr.nullable().optional(),
  station_id: id.nullable(),
  station_name_ar: nameAr.nullable().optional(),
  from_date: dateString,
  to_date: dateString,
  reason: reasonText,
  created_by: id,
  created_at: isoTimestamp,
  revoked_at: isoTimestamp.nullable(),
  revoked_by: id.nullable(),
  revoked_reason: reasonText.nullable(),
})
export type DelegationRow = z.infer<typeof delegationRowSchema>
