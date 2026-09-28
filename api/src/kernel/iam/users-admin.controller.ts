import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  acceptInvitationSchema,
  deactivateUserSchema,
  externalUsersQuerySchema,
  fieldVisibilityQuerySchema,
  inviteUserSchema,
  linkUserPersonSchema,
  offboardUserSchema,
  reactivateUserSchema,
  rolesQuerySchema,
  reverifyUserSchema,
  setFieldVisibilitySchema,
  setUserRolesSchema,
  setUserScopesSchema,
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
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, pagedList, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { Public, requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { RoleRow } from '@tajwal/contracts'
import type { Principal } from './index.js'
import {
  createExternalUserService,
  createUserAdminService,
  type Clock,
  type InvitationIssued,
  type UserAdminService,
} from './phase1.js'

/**
 * A-13 (user administration) and A-18's reps tab over HTTP — spec §4's `users` row.
 *
 * `GET /users` itself stays on phase 0's `UserController`: it is registered on
 * `AppModule` and already serves the paged directory the platform gate asserts against
 * (`gates/p0/pagination-row-count.spec.ts`). Registering a second handler for one route
 * is how two answers to "who are the users" come to exist, so this controller adds only
 * what phase 0 did not have.
 *
 * Every mutation here is SENSITIVE (§5.8): the schema carries `reason`, the service
 * refuses without one (422 `ReasonRequired`, PD-44), and the audit event records actor,
 * role, reason and ip in the same transaction as the change.
 */

/**
 * The production clock — the one place in the whole client-rep lifecycle where the wall
 * clock is read. Everything downstream takes it as a parameter so the lapse behaviour
 * can be asked about a different day (`gates/p1/external-lifecycle.spec.ts`).
 */
const systemClock: Clock = { now: () => new Date() }

function services(): UserAdminService {
  return createUserAdminService({ external: createExternalUserService({ clock: systemClock }) })
}

/**
 * Services throw a plain `Error` naming the row that is missing; only the HTTP layer
 * knows that means 404. The same translation `kernel/org`'s controllers use.
 */
export async function notFoundOnMissing<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function actorOf(req: HttpRequest): Principal {
  return requestScope(req).principal
}

@Controller('users')
export class UsersAdminController {
  /**
   * A-18's reps tab (`useExternalUsers()`, spec §5). Not named in §4's endpoint table,
   * which lists the `/users` verbs only — but the tab it feeds is, and `days_to_due` is
   * computed server-side here precisely so a browser in another timezone is not what
   * decides whether an account lapsed today (INV-9).
   */
  @RequirePermission('iam.external.read')
  @Get('external')
  async listExternal(
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<ExternalRepRow>> {
    const parsed = zodBody(externalUsersQuerySchema).transform(query, { type: 'query' })
    const external = createExternalUserService({ clock: systemClock })
    const { rows, total_row_count, totals } = await external.list({
      ...(parsed.client === undefined ? {} : { clientId: parsed.client }),
      page: pageOf(parsed),
    })
    return { rows, total_row_count, totals }
  }

  /**
   * The realm law lives behind this endpoint and not only in the schema: `external`
   * requires `client_id`, `staff` refuses one. THREE codes, because one endpoint serves
   * both realms of ACCOUNT plus the client's own delegated admin (PD-454, spec §2.9) —
   * the permission guard OR-s them, and the realm law inside `can()` keeps that from
   * widening anything. `portals.external_admin.invite` reaches an external session only
   * (PD-34); `assertActorSharesClient` inside `external.service.ts`'s `invite()` bounds
   * that admin to its OWN client (a different `client_id` in the body → 403).
   */
  @RequirePermission('iam.users.invite', 'iam.external.invite', 'portals.external_admin.invite')
  @Post('invite')
  async invite(
    @Body(zodBody(inviteUserSchema)) body: InviteUserInput,
    @Req() req: HttpRequest,
  ): Promise<InvitationIssued> {
    return notFoundOnMissing(() => services().invite(body, actorOf(req).userAccountId))
  }

  /**
   * `POST /users/{id}/link-person` — bind or rebind an EXISTING ESS account to a
   * person. Under the SAME authority as `invite`: this is the ESS login's own
   * administration (the role set does not move; the person S-1 scopes to does), so it
   * is not a separately grantable cell in the matrix — `resend-invitation` sits under
   * `invite` for the same reason. Sensitive: `reason` is required (422
   * `ReasonRequired`) and the audit event carries the before/after link.
   */
  @RequirePermission('iam.users.invite')
  @Post(':id/link-person')
  @HttpCode(200)
  async linkPerson(
    @Param('id') id: string,
    @Body(zodBody(linkUserPersonSchema)) body: LinkUserPersonInput,
    @Req() req: HttpRequest,
  ): Promise<UserRow> {
    return notFoundOnMissing(() => services().linkPerson(id, body, actorOf(req)))
  }

  /**
   * The admin's only way to get a link back once the invite dialog has closed: the
   * token is never stored in the clear (`invite()`'s own comment), so this mints a
   * FRESH one rather than redisplaying the old one — which is also why the previous
   * link stops working the moment this runs. Same three codes as `invite` (resend is a
   * sub-action of it, not a separately grantable permission).
   */
  @RequirePermission('iam.users.invite', 'iam.external.invite', 'portals.external_admin.invite')
  @Post(':id/resend-invitation')
  async resendInvitation(
    @Param('id') id: string,
    @Req() req: HttpRequest,
  ): Promise<InvitationIssued> {
    return notFoundOnMissing(() => services().resendInvitation(id, actorOf(req).userAccountId))
  }

  /**
   * PUBLIC, and the token is the whole authentication: the account has no password
   * until this call sets one. `@Public()` skips the session guard — a person accepting
   * an invitation has no session yet, by definition.
   */
  @Public()
  @Post(':id/accept-invitation')
  async acceptInvitation(
    @Param('id') id: string,
    @Body(zodBody(acceptInvitationSchema)) body: AcceptInvitationInput,
  ): Promise<UserRow> {
    return notFoundOnMissing(() => services().acceptInvitation(id, body))
  }

  @RequirePermission('iam.users.deactivate')
  @Post(':id/deactivate')
  async deactivate(
    @Param('id') id: string,
    @Body(zodBody(deactivateUserSchema)) body: DeactivateUserInput,
    @Req() req: HttpRequest,
  ): Promise<UserRow> {
    return notFoundOnMissing(() => services().deactivate(id, body, actorOf(req).userAccountId))
  }

  /**
   * The way back from `deactivate`, under the SAME permission: the authority that may
   * archive an account may restore it, and a separate code would be one more grid cell
   * saying the same thing (resend-invitation sits under `invite` for the same reason).
   * 422 unless the account is `deactivated`, and always 422 for an offboarded client
   * rep — §5.8 re-invites, it does not resurrect.
   */
  @RequirePermission('iam.users.deactivate')
  @Post(':id/reactivate')
  async reactivate(
    @Param('id') id: string,
    @Body(zodBody(reactivateUserSchema)) body: ReactivateUserInput,
    @Req() req: HttpRequest,
  ): Promise<UserRow> {
    return notFoundOnMissing(() => services().reactivate(id, body, actorOf(req).userAccountId))
  }

  /**
   * The sponsor said the person still works there; Tajwal — or, since phase 6,
   * the client's own delegated admin (PD-454) — records it and the clock moves.
   * `portals.external_admin.reverify` reaches an external session only (PD-34); the
   * service's `assertActorSharesClient` bounds it to the admin's OWN client.
   */
  @RequirePermission('iam.external.reverify', 'portals.external_admin.reverify')
  @Post(':id/reverify')
  async reverify(
    @Param('id') id: string,
    @Body(zodBody(reverifyUserSchema)) body: ReverifyUserInput,
    @Req() req: HttpRequest,
  ): Promise<ExternalRepRow> {
    return notFoundOnMissing(() => services().reverify(id, body, actorOf(req)))
  }

  /**
   * Sensitive. The SERVICE additionally admits the client's own delegated admin — an
   * external principal of the same client — because waiting for Tajwal to notice that
   * somebody left the client is the exact failure §5.8 exists to prevent. That path is
   * reachable through THIS route as of phase 6 (PD-454): `portals.external_admin.
   * offboard` reaches an external session (PD-34's `permissionRealm()` maps it to
   * `portals.*` only), OR'ed with the staff code; `external.service.ts`'s
   * `assertActorSharesClient` is the service-side bound to the admin's OWN client.
   */
  @RequirePermission('iam.external.offboard', 'portals.external_admin.offboard')
  @Post(':id/offboard')
  async offboard(
    @Param('id') id: string,
    @Body(zodBody(offboardUserSchema)) body: OffboardUserInput,
    @Req() req: HttpRequest,
  ): Promise<ExternalRepRow> {
    return notFoundOnMissing(() => services().offboard(id, body, actorOf(req)))
  }

  /** The COMPLETE dated grant set, not a delta. 409 `SelfGrant` on one's own account. */
  @RequirePermission('iam.users.grant_role')
  @Put(':id/roles')
  async setRoles(
    @Param('id') id: string,
    @Body(zodBody(setUserRolesSchema)) body: SetUserRolesInput,
    @Req() req: HttpRequest,
  ): Promise<UserRow> {
    return notFoundOnMissing(() => services().setRoles(id, body, actorOf(req)))
  }

  @RequirePermission('iam.users.set_scope')
  @Put(':id/scopes')
  async setScopes(
    @Param('id') id: string,
    @Body(zodBody(setUserScopesSchema)) body: SetUserScopesInput,
    @Req() req: HttpRequest,
  ): Promise<UserRow> {
    return notFoundOnMissing(() => services().setScopes(id, body, actorOf(req)))
  }
}

/**
 * `GET /roles` and `GET|PUT /roles/{id}/field-visibility` — A-13's roles and fields tabs.
 * The matrix the second pair edits is what `project()` applies server-side; the UI
 * reflects it and never implements it.
 */
@Controller('roles')
export class RoleFieldVisibilityController {
  /**
   * The role catalogue (P1-FIX-18). A-13's roles tab, its fields-tab role picker and
   * A-18's invite form all need it, and it did not exist: `useRoles()` was wired to a
   * route that answers 404 against a real server, so three surfaces of A-13 were correct
   * in the tests — which stub `fetch` — and empty in the running app. That is the same
   * shape as `can()` matrix-tested 1,196 ways and called by no controller, one layer up,
   * and it is why gate.md §3 walks the app rather than trusting the suite.
   *
   * `user_count` is here rather than derived in the browser because a role nobody holds is
   * exactly what an administrator is looking for on this screen, and counting it client-side
   * would mean counting only the page that happened to be loaded (INV-9).
   */
  @RequirePermission('iam.users.read')
  @Get()
  async listRoles(@Query() query: Record<string, string>): Promise<ListResponse<RoleRow>> {
    const parsed = zodBody(rolesQuerySchema).transform(query, { type: 'query' })
    const realm = parsed.realm
    const where = realm ? 'WHERE r.realm = $1' : ''
    const values = realm ? [realm] : []
    return pagedList<RoleRow>(appPool(), {
      select: `r.id, r.code, r.name_ar, r.name_en, r.realm, r.is_system, r.description,
              (SELECT count(*)
                 FROM user_role ur
                WHERE ur.role_id = r.id
                  AND ur.withdrawn_at IS NULL
                  AND ur.valid_from <= CURRENT_DATE
                  AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to))::int AS user_count`,
      from: 'role r',
      where: where || undefined,
      values,
      orderBy: ['realm ASC', 'code ASC', 'id ASC'],
      mapRow: (row) => ({ ...row, user_count: Number(row.user_count) }) as RoleRow,
      page: pageOf(parsed),
    })
  }

  @RequirePermission('iam.users.read')
  @Get(':id/field-visibility')
  async get(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<FieldVisibilityRow>> {
    const parsed = zodBody(fieldVisibilityQuerySchema).transform(query, { type: 'query' })
    return services().fieldVisibilityPage(id, pageOf(parsed))
  }

  /** Sensitive: unmasking a column is the change nobody should make silently. */
  @RequirePermission('iam.role.set_field_visibility')
  @Put(':id/field-visibility')
  async set(
    @Param('id') id: string,
    @Body(zodBody(setFieldVisibilitySchema)) body: SetFieldVisibilityInput,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<FieldVisibilityRow>> {
    const rows = await services().setFieldVisibility(id, body, actorOf(req).userAccountId)
    return { rows, total_row_count: rows.length, totals: {} }
  }
}
