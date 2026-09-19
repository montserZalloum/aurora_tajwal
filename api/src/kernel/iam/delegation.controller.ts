import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common'
import {
  createDelegationSchema,
  delegationsQuerySchema,
  revokeDelegationSchema,
  type CreateDelegationInput,
  type DelegationRow,
  type RevokeDelegationInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDelegationService } from './phase1.js'
import { notFoundOnMissing } from './users-admin.controller.js'

/**
 * `GET /delegations?scope=` · `POST /delegations` · `POST /delegations/{id}/revoke`
 * (spec §4). A-18's second tab, with a "phase 6" callout: the rows are real and
 * auditable now, and the approval path that HONOURS them is phase 6. Nothing in this
 * phase consults a delegation, which is why there is no endpoint that asks one a
 * question — a consulting endpoint written now is one some caller quietly starts
 * trusting before the approval path exists.
 */
@Controller('delegations')
export class DelegationController {
  @RequirePermission('iam.delegation.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<DelegationRow>> {
    const scope = stringParam(query, 'scope')
    const parsed = delegationsQuerySchema.parse(scope === undefined ? {} : { scope })
    const { rows, total_row_count } = await createDelegationService().list(parsed)
    return { rows, total_row_count, totals: {} }
  }

  /**
   * Sensitive (§5.8): the audit reads better than the dates ever will. OR-ed
   * with `iam.delegation.create_own` (spec §2.8, PD-454): a delegator covering
   * their own absence needs no admin. `PgDelegationService.create` tells the
   * two paths apart by `input.from_user_id === principal.userAccountId`, never
   * by which of these two codes the caller happened to hold.
   */
  @RequirePermission('iam.delegation.create', 'iam.delegation.create_own')
  @Post()
  async create(
    @Body(zodBody(createDelegationSchema)) body: CreateDelegationInput,
    @Req() req: HttpRequest,
  ): Promise<DelegationRow> {
    return createDelegationService().create(body, requestScope(req).principal.userAccountId)
  }

  /** Archival, never deletion: a delegation used and then deleted is an approval nobody
   * can account for. `revoked_at` / `revoked_by` / `revoked_reason` are set and the row stays. */
  @RequirePermission('iam.delegation.revoke')
  @Post(':id/revoke')
  async revoke(
    @Param('id') id: string,
    @Body(zodBody(revokeDelegationSchema)) body: RevokeDelegationInput,
    @Req() req: HttpRequest,
  ): Promise<DelegationRow> {
    return notFoundOnMissing(() =>
      createDelegationService().revoke(id, body, requestScope(req).principal.userAccountId),
    )
  }
}
