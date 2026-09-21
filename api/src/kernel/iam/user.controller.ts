import { Controller, Get, Query, Req } from '@nestjs/common'
import { usersQuerySchema, type UserRow } from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createExternalUserService, createUserAdminService, type Clock } from './phase1.js'

/**
 * `GET /api/users?realm=&status=` — the A-13 directory.
 *
 * Phase 0 answered this with its own SELECT over `user_account`, which was right when
 * there was nothing else: invitation and role assignment were P1 work and the row needed
 * only a login and a status. Phase 1's `userRowSchema` is a different row — it carries the
 * DATED role grants, the data scopes, and `is_self` — and A-13 was wired to all three
 * while the endpoint still served phase 0's five columns (P1-FIX-19).
 *
 * The one that mattered was `is_self`. It arrives `undefined` from the narrow SELECT, so
 * the screen offers the administrator an editor for his own roles that the API then
 * refuses with 409 `SelfGrant` — and `userRowSchema`'s own comment says why the UI must
 * not work this out by comparing ids: it does not reliably know the session's account id,
 * and a wrong guess either blocks an admin from a row he may edit or offers him a form
 * that cannot be submitted.
 *
 * So the body is now `UserAdminService.list`, which produces exactly that row. The PAGE
 * WINDOW is owned by that service: `total_row_count` is a promise about the whole
 * filtered set (INV-9, PD-30), and `gates/p0/pagination-row-count.spec.ts` asserts this
 * endpoint keeps it across four page windows. The controller only validates the canonical
 * query and passes the resulting window through.
 *
 * Still carries no `password_hash`, `failed_login_count` or `locked_until` (PD-27): those
 * are login-protocol internals, not directory fields, and no role's `field_visibility` row
 * was ever meant to be the thing standing between a client and an account's credential
 * state.
 */
const systemClock: Clock = { now: () => new Date() }

@Controller('users')
export class UserController {
  @RequirePermission('iam.user_account.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<UserRow>> {
    const parsed = zodBody(usersQuerySchema).transform(query, { type: 'query' })

    const admin = createUserAdminService({
      external: createExternalUserService({ clock: systemClock }),
    })
    const { rows, total_row_count, totals } = await admin.list(
      parsed,
      requestScope(request).principal.userAccountId,
    )

    return { rows, total_row_count, totals }
  }
}
