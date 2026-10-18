import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createLeaveBalanceOpeningSchema,
  OpeningBatchPosted,
  createLeaveRequestSchema,
  createLeaveCorrectionSchema,
  decideLeaveCorrectionSchema,
  createLeaveTypeSchema,
  decideLeaveRequestSchema,
  leaveBalancesQuerySchema,
  leaveTypesQuerySchema,
  leaveRequestsQuerySchema,
  leaveCorrectionsQuerySchema,
  leaveCorrectionPreviewQuerySchema,
  updateLeaveTypeSchema,
  type CreateLeaveBalanceOpeningInput,
  type CreateLeaveRequestInput,
  type CreateLeaveCorrectionInput,
  type DecideLeaveCorrectionInput,
  type CreateLeaveTypeInput,
  type DecideLeaveRequestInput,
  type LeaveBalanceOpeningResponse,
  type LeaveBalancesQuery,
  type LeaveBalancesResponse,
  type LeaveTypesQuery,
  type LeaveRequestApproveResponse,
  type LeaveRequestResponse,
  type LeaveRequestsQuery,
  type LeaveRequestsResponse,
  type LeaveCorrectionsQuery,
  type LeaveCorrectionsResponse,
  type LeaveCorrectionPreview,
  type LeaveCorrectionPreviewQuery,
  type LeaveTypeResponse,
  type LeaveTypesResponse,
  type UpdateLeaveTypeInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createLeaveBalanceService, createLeaveCorrectionService, createLeaveRequestService, createLeaveTypeService } from './index.js'

/**
 * The leave HTTP surface (spec §4; A-7, P-5).
 *
 * Every route is `@RequirePermission`-guarded (the matrix rows already exist:
 * `payroll.leave.manage_types` for the type writes, `payroll.leave.read` for reads,
 * `payroll.leave.request` for create, `payroll.leave.decide` for approve/reject/cancel,
 * `payroll.leave.opening_balance` for the phase-8 opening import). Every mutating route
 * accepts `Idempotency-Key` through the global interceptor.
 *
 * TYPED 404, NEVER 403. A by-id row outside the session's legal entity is «does not
 * exist»: the service scopes on the entity the controller threads through
 * `WriteContext.legalEntityId` and throws a plain `Error` naming the row, which
 * `notFoundOn404` turns into Nest's `NotFoundException` in the one error envelope
 * (CONVENTIONS §4/§5, PD-164/PD-191).
 */

function writeContextFrom(req: HttpRequest, reason?: string): WriteContext & { legalEntityId: string } {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}

async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

@Controller('leave-types')
export class LeaveTypeController {
  @RequirePermission('payroll.leave.read')
  @Get()
  async list(
    @Query(zodBody(leaveTypesQuerySchema)) query: LeaveTypesQuery,
    @Req() req: HttpRequest,
  ): Promise<LeaveTypesResponse> {
    return await createLeaveTypeService().list(requestScope(req), query)
  }

  /** P5-FIX-01 — `GET /leave-types/{id}` (PD-94): the type with its tiers and window. */
  @RequirePermission('payroll.leave.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<LeaveTypeResponse> {
    return await notFoundOn404(() => createLeaveTypeService().get(requestScope(req), id))
  }

  @RequirePermission('payroll.leave.manage_types')
  @Post()
  async create(
    @Body(zodBody(createLeaveTypeSchema)) body: CreateLeaveTypeInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveTypeResponse> {
    return await createLeaveTypeService().create(body, writeContextFrom(req))
  }

  @RequirePermission('payroll.leave.manage_types')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateLeaveTypeSchema)) body: UpdateLeaveTypeInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveTypeResponse> {
    return await notFoundOn404(() => createLeaveTypeService().update(id, body, writeContextFrom(req)))
  }
}

@Controller('leave-balances')
export class LeaveBalanceController {
  @RequirePermission('payroll.leave.read')
  @Get()
  async list(
    @Query(zodBody(leaveBalancesQuerySchema)) query: LeaveBalancesQuery,
    @Req() req: HttpRequest,
  ): Promise<LeaveBalancesResponse> {
    return await notFoundOn404(() => createLeaveBalanceService().list(requestScope(req), query))
  }

  @RequirePermission('payroll.leave.opening_balance')
  @Post('opening')
  async opening(
    @Body(zodBody(createLeaveBalanceOpeningSchema)) body: CreateLeaveBalanceOpeningInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveBalanceOpeningResponse> {
    const scope = requestScope(req)
    const entityId = scope.principal.legalEntityId
    const postedBatch = await appPool().query<{ id: string }>(
      `SELECT b.id FROM opening_balance_batch b
        WHERE b.legal_entity_id = $1 AND b.status = 'posted'
        ORDER BY b.id LIMIT 1`,
      [entityId],
    )
    const row = postedBatch.rows[0]
    if (row) throw new OpeningBatchPosted(row.id)
    return await notFoundOn404(() => createLeaveBalanceService().opening(body, writeContextFrom(req)))
  }
}

@Controller('leave-requests')
export class LeaveRequestController {
  /** P5-FIX-01 — `GET /leave-requests?person=&as_of=` (PD-94), the P-5 request list. */
  @RequirePermission('payroll.leave.read')
  @Get()
  async list(
    @Query(zodBody(leaveRequestsQuerySchema)) query: LeaveRequestsQuery,
    @Req() req: HttpRequest,
  ): Promise<LeaveRequestsResponse> {
    return await createLeaveRequestService().list(requestScope(req), query)
  }

  @RequirePermission('payroll.leave.request')
  @Post()
  async create(
    @Body(zodBody(createLeaveRequestSchema)) body: CreateLeaveRequestInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveRequestResponse> {
    return await notFoundOn404(() =>
      createLeaveRequestService().create(body, writeContextFrom(req)),
    )
  }

  @RequirePermission('payroll.leave.decide')
  @HttpCode(200)
  @Post(':id/approve')
  async approve(
    @Param('id') id: string,
    @Body(zodBody(decideLeaveRequestSchema)) body: DecideLeaveRequestInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveRequestApproveResponse> {
    return await notFoundOn404(() =>
      createLeaveRequestService().decide(id, body, writeContextFrom(req), 'approve'),
    )
  }

  @RequirePermission('payroll.leave.decide')
  @HttpCode(200)
  @Post(':id/reject')
  async reject(
    @Param('id') id: string,
    @Body(zodBody(decideLeaveRequestSchema)) body: DecideLeaveRequestInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveRequestApproveResponse> {
    return await notFoundOn404(() =>
      createLeaveRequestService().decide(id, body, writeContextFrom(req), 'reject'),
    )
  }

  @RequirePermission('payroll.leave.decide')
  @HttpCode(200)
  @Post(':id/cancel')
  async cancel(
    @Param('id') id: string,
    @Body(zodBody(decideLeaveRequestSchema)) body: DecideLeaveRequestInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveRequestApproveResponse> {
    return await notFoundOn404(() =>
      createLeaveRequestService().decide(id, body, writeContextFrom(req), 'cancel'),
    )
  }

  @RequirePermission('payroll.leave.correct')
  @HttpCode(200)
  @Post(':id/corrections')
  async proposeCorrection(
    @Param('id') id: string,
    @Body(zodBody(createLeaveCorrectionSchema)) body: CreateLeaveCorrectionInput,
    @Req() req: HttpRequest,
  ) {
    return await notFoundOn404(() =>
      createLeaveCorrectionService().propose(id, body, writeContextFrom(req, body.note)),
    )
  }

  @RequirePermission('payroll.leave.correct')
  @Get(':id/correction-preview')
  async correctionPreview(
    @Param('id') id: string,
    @Query(zodBody(leaveCorrectionPreviewQuerySchema)) query: LeaveCorrectionPreviewQuery,
    @Req() req: HttpRequest,
  ): Promise<LeaveCorrectionPreview> {
    return await notFoundOn404(() =>
      createLeaveCorrectionService().preview(id, requestScope(req).principal.legalEntityId, query),
    )
  }
}

@Controller('leave-corrections')
export class LeaveCorrectionController {
  @RequirePermission('payroll.leave.read')
  @Get()
  async list(
    @Query(zodBody(leaveCorrectionsQuerySchema)) query: LeaveCorrectionsQuery,
    @Req() req: HttpRequest,
  ): Promise<LeaveCorrectionsResponse> {
    return await createLeaveCorrectionService().list({ legalEntityId: requestScope(req).principal.legalEntityId }, query)
  }

  @RequirePermission('payroll.leave.correct_approve')
  @HttpCode(200)
  @Post(':id/approve')
  async approveCorrection(
    @Param('id') id: string,
    @Body(zodBody(decideLeaveCorrectionSchema)) body: DecideLeaveCorrectionInput,
    @Req() req: HttpRequest,
  ) {
    return await notFoundOn404(() =>
      createLeaveCorrectionService().decide(id, body, writeContextFrom(req, body.decision_note ?? 'تصحيح إجازة معتمدة'), 'approve'),
    )
  }

  @RequirePermission('payroll.leave.correct_approve')
  @HttpCode(200)
  @Post(':id/reject')
  async rejectCorrection(
    @Param('id') id: string,
    @Body(zodBody(decideLeaveCorrectionSchema)) body: DecideLeaveCorrectionInput,
    @Req() req: HttpRequest,
  ) {
    return await notFoundOn404(() =>
      createLeaveCorrectionService().decide(id, body, writeContextFrom(req, body.decision_note ?? 'رفض تصحيح الإجازة'), 'reject'),
    )
  }

  @RequirePermission('payroll.leave.correct')
  @HttpCode(200)
  @Post(':id/withdraw')
  async withdrawCorrection(
    @Param('id') id: string,
    @Body(zodBody(decideLeaveCorrectionSchema)) body: DecideLeaveCorrectionInput,
    @Req() req: HttpRequest,
  ) {
    return await notFoundOn404(() =>
      createLeaveCorrectionService().decide(id, body, writeContextFrom(req, body.decision_note ?? 'سحب طلب التصحيح'), 'withdraw'),
    )
  }
}
