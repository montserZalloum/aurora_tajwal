import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  type ApprovalChainsResponse,
  actSchema,
  batchSchema,
  chainsQuerySchema,
  chainCoverageQuerySchema,
  approvalChainTreeQuerySchema,
  historyQuerySchema,
  createApprovalChainSchema,
  endApprovalChainSchema,
  resolveChainQuerySchema,
  rejectSchema,
  updateApprovalChainSchema,
  updateStationSchema,
  approvalInboxQuerySchema,
  approvalDayPathQuerySchema,
  approvalInboxFilterOptionsSchema,
  type ActInput,
  type ActResponse,
  type ApprovalChainWithStations,
  approvalChainPreviewSchema,
  type ApprovalChainPreviewInput,
  type ApprovalChainPreviewResponse,
  type ApprovalInboxQuery,
  type ApprovalInboxResponse,
  type ApprovalInboxFilterOptions,
  type ApprovalDayPathQuery,
  type ApprovalDayPathResponse,
  type ApprovalChainEditorOptions,
  type WorkflowReasonCodesResponse,
  type ApprovalStationRow,
  type ApprovalSubjectKind,
  type BatchInput,
  type BatchResponse,
  type ChainsQuery,
  type ChainCoverageQuery,
  type ChainCoverageResponse,
  type ApprovalChainTreeQuery,
  type ApprovalChainTreeResponse,
  type CreateApprovalChainInput,
  type EndApprovalChainInput,
  type HistoryResponse,
  type HistoryQuery,
  type RejectInput,
  type RejectResponse,
  type ResolveChainQuery,
  type UpdateApprovalChainInput,
  type UpdateStationInput,
  type DailySheetApprovalResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { subjectLegalEntityId } from './approval.service.js'
import { loadDepartmentSubjectContext } from './chain.service.js'
import { createApprovalService, createBatchService, createChainService, type ActorContext } from './index.js'
import { readApprovalChainEditorOptions, readApprovalInboxFilterOptions, readWorkflowReasonCodes } from './approval-routing-read.service.js'

/**
 * `ApprovalController` — the chain CRUD/resolve routes and the single-subject
 * act/reject/history/queue path (spec §4; PD-454's codes). Every mutating
 * route resolves its service FRESH inside the handler
 * (`chain.factories.ts`/`approval.factories.ts`'s own seam), never at
 * construction time — the phase-3/phase-4 idiom `daily-sheets.controller.ts`
 * follows.
 *
 * TENANCY (CONVENTIONS §5, M1 10a–c, M11 7a–b): every route that addresses a
 * row by id must answer 404, never 403, outside the caller's own
 * `legal_entity_id`. `ChainService.get`/`.fork`/`.updateStation` and
 * `ApprovalService.history` (`index.ts`, fixed by P6-T02a) carry no
 * `ScopeContext`/actor of their own, so THIS controller enforces the rule for
 * those four routes by comparing the loaded row's `legal_entity_id` against
 * `requestScope(req).principal.legalEntityId` before answering (never before
 * running the underlying query — `assertOwnEntity` below runs AFTER the
 * lookup, on the row it found, the same "the query answers 404 on its own"
 * shape `notFoundOn404` gives every other not-found path). `act`/`reject`/
 * `queue` take an `ActorContext` WITH `legalEntityId`, so their own services
 * scope the row lookup directly (a foreign entity's station/subject simply
 * does not exist to that query) — no separate check needed here for those
 * three.
 */

/** The "does not exist" → 404 translation every other module's controller uses
 *  (`assignment-support.ts`, `sync-support.ts`) — copied locally, CONVENTIONS
 *  §1 (no cross-module reach for an internal helper). */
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

function writeContextFrom(req: HttpRequest, reason?: string) {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    legalEntityId: scope.principal.legalEntityId,
    reason,
    ip: req.ip,
  }
}

/**
 * `ActorContext` (`index.ts`'s own doc comment): "who is acting, who they are
 * acting FOR". `actingForUserId`/`delegationId` are ALWAYS `null` here — P6-T06
 * owes the guard that resolves an active delegation into them; every
 * `coalesce(acting_for_user_id, actor_id)` check downstream already reads that
 * seam by name.
 */
function actorContextFrom(req: HttpRequest): ActorContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actingForUserId: null,
    delegationId: null,
    realm: scope.principal.realm,
    legalEntityId: scope.principal.legalEntityId,
    permissions: scope.principal.permissions,
  }
}

/** Throws the SAME 404 a missing row gets when `row.legal_entity_id` is not
 *  the caller's own — "a foreign-entity row is a row that does not exist". */
function assertOwnEntity<T extends { legal_entity_id: string }>(row: T, req: HttpRequest, entityLabel: string): T {
  const { principal } = requestScope(req)
  if (row.legal_entity_id !== principal.legalEntityId) {
    throw new NotFoundException(`${entityLabel} does not exist`)
  }
  return row
}

@Controller()
export class ApprovalController {
  // ---------------------------------------------------------- approval-chains

  @RequirePermission('workflow.approval_chain.read')
  @Get('approval-chains')
  async list(
    @Query(zodBody(chainsQuerySchema)) query: ChainsQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainsResponse> {
    return createChainService().list(query, requestScope(req).principal.legalEntityId)
  }

  @RequirePermission('workflow.approval_chain.read')
  @Get('approval-chains/editor-options')
  async editorOptions(@Req() req: HttpRequest): Promise<ApprovalChainEditorOptions> {
    return readApprovalChainEditorOptions(requestScope(req).principal.legalEntityId)
  }

  @RequirePermission('workflow.approval_chain.read')
  @Post('approval-chains/preview')
  async previewChain(
    @Body(zodBody(approvalChainPreviewSchema)) body: ApprovalChainPreviewInput,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainPreviewResponse> {
    const preview = await createChainService().preview(body, requestScope(req).principal.legalEntityId)
    if (!preview) throw new NotFoundException(`${body.scope_kind} ${body.scope_ref} does not exist`)
    return preview
  }

  @RequirePermission('workflow.approval.read', 'attendance.attendance_record.manage')
  @Get('approvals/workflow-reasons')
  async workflowReasons(@Req() req: HttpRequest): Promise<WorkflowReasonCodesResponse> {
    return readWorkflowReasonCodes(requestScope(req).principal.legalEntityId)
  }

  @RequirePermission('workflow.approval_chain.read')
  @Get('approval-chains/coverage')
  async chainCoverage(
    @Query(zodBody(chainCoverageQuerySchema)) query: ChainCoverageQuery,
    @Req() req: HttpRequest,
  ): Promise<ChainCoverageResponse> {
    return createChainService().chainCoverage(query, requestScope(req).principal.legalEntityId)
  }

  @RequirePermission('workflow.approval_chain.read')
  @Get('approval-chains/tree')
  async tree(
    @Query(zodBody(approvalChainTreeQuerySchema)) query: ApprovalChainTreeQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainTreeResponse> {
    const tree = await createChainService().tree(query, requestScope(req).principal.legalEntityId)
    if (!tree) throw new NotFoundException(`client ${query.client_id} does not exist`)
    return tree
  }

  @RequirePermission('workflow.approval.read', 'portals.client.view')
  @Get('approvals/inbox')
  async inbox(
    @Query(zodBody(approvalInboxQuerySchema)) query: ApprovalInboxQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalInboxResponse> {
    return createApprovalService().inbox(query, actorContextFrom(req))
  }

  @RequirePermission('workflow.approval.read')
  @Get('approvals/inbox/filter-options')
  async inboxFilterOptions(@Req() req: HttpRequest): Promise<ApprovalInboxFilterOptions> {
    const { principal } = requestScope(req)
    return approvalInboxFilterOptionsSchema.parse(
      await readApprovalInboxFilterOptions(principal.userAccountId, principal.legalEntityId),
    )
  }

  @RequirePermission('workflow.approval.read')
  @Get('approvals/day-path')
  async dayPath(
    @Query(zodBody(approvalDayPathQuerySchema)) query: ApprovalDayPathQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalDayPathResponse> {
    return notFoundOn404(() => createApprovalService().dayPath(query, actorContextFrom(req)))
  }

  @RequirePermission('workflow.approval.read', 'attendance.attendance_record.manage')
  @Get('approvals/:station/queue')
  async stationQueue(
    @Param('station') stationId: string,
    @Query(zodBody(approvalInboxQuerySchema)) query: ApprovalInboxQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalInboxResponse> {
    return createApprovalService().inbox({ ...query, station_id: stationId }, actorContextFrom(req))
  }

  @RequirePermission('workflow.approval.read', 'attendance.attendance_record.manage', 'portals.client.view')
  @Get('daily-sheets/:id/approval')
  async dailySheetApproval(
    @Param('id') id: string,
    @Req() req: HttpRequest,
  ): Promise<DailySheetApprovalResponse> {
    return notFoundOn404(() => createApprovalService().dailySheetApproval(id, actorContextFrom(req)))
  }

  @RequirePermission('workflow.approval_chain.update')
  @Post('approval-chains')
  async create(
    @Body(zodBody(createApprovalChainSchema)) body: CreateApprovalChainInput,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainWithStations> {
    return createChainService().create(body, writeContextFrom(req))
  }

  @RequirePermission('workflow.approval_chain.read')
  @Get('approval-chains/resolve')
  async resolve(
    @Query(zodBody(resolveChainQuerySchema)) query: ResolveChainQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainWithStations> {
    const context = await loadDepartmentSubjectContext(query.department_id)
    if (!context) throw new NotFoundException(`department ${query.department_id} does not exist`)
    assertOwnEntity({ legal_entity_id: context.legalEntityId }, req, 'department')
    const { chain } = await createChainService().resolve({
      legalEntityId: context.legalEntityId,
      departmentId: query.department_id,
      entryDate: query.date,
    })
    return createChainService().get(chain.id)
  }

  @RequirePermission('workflow.approval_chain.read')
  @Get('approval-chains/:id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<ApprovalChainWithStations> {
    const chain = await notFoundOn404(() => createChainService().get(id))
    return assertOwnEntity(chain, req, 'approval_chain')
  }

  @RequirePermission('workflow.approval_chain.update')
  @Put('approval-chains/:id')
  async fork(
    @Param('id') id: string,
    @Body(zodBody(updateApprovalChainSchema)) body: UpdateApprovalChainInput,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainWithStations> {
    const existing = await notFoundOn404(() => createChainService().get(id))
    assertOwnEntity(existing, req, 'approval_chain')
    return notFoundOn404(() => createChainService().fork(id, body, writeContextFrom(req)))
  }

  @RequirePermission('workflow.approval_chain.update')
  @HttpCode(200)
  @Post('approval-chains/:id/end')
  async end(
    @Param('id') id: string,
    @Body(zodBody(endApprovalChainSchema)) body: EndApprovalChainInput,
    @Req() req: HttpRequest,
  ): Promise<ApprovalChainWithStations> {
    const existing = await notFoundOn404(() => createChainService().get(id))
    assertOwnEntity(existing, req, 'approval_chain')
    return notFoundOn404(() => createChainService().end(id, body, writeContextFrom(req)))
  }

  @RequirePermission('workflow.approval_chain.update')
  @Delete('approval-chains/:id')
  async remove(@Param('id') id: string, @Req() req: HttpRequest): Promise<void> {
    const existing = await notFoundOn404(() => createChainService().get(id))
    assertOwnEntity(existing, req, 'approval_chain')
    return notFoundOn404(() => createChainService().remove(id, writeContextFrom(req)))
  }

  @RequirePermission('workflow.approval_chain.update')
  @Put('approval-chains/:id/stations/:sid')
  async updateStation(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @Body(zodBody(updateStationSchema)) body: UpdateStationInput,
    @Req() req: HttpRequest,
  ): Promise<ApprovalStationRow> {
    const existing = await notFoundOn404(() => createChainService().get(id))
    assertOwnEntity(existing, req, 'approval_chain')
    return notFoundOn404(() => createChainService().updateStation(id, sid, body, writeContextFrom(req)))
  }

  // ------------------------------------------------------------- approvals

  /**
   * `POST /approvals/{station}/batch` (spec §2.5, §4; PD-454). Separate permission
   * from `.act` (M3 case 5a: `.act` without `.batch` is 403 by name, not merely a
   * narrower route). Idempotency as every other write — `IdempotencyInterceptor` is
   * global (`idempotency.interceptor.ts`), so no per-route wiring is needed here.
   */
  @RequirePermission('workflow.approval.batch', 'portals.client.batch')
  @HttpCode(200)
  @Post('approvals/:station/batch')
  async batch(
    @Param('station') station: string,
    @Body(zodBody(batchSchema)) body: BatchInput,
    @Req() req: HttpRequest,
  ): Promise<BatchResponse> {
    return notFoundOn404(() => createBatchService().batch(station, body, actorContextFrom(req)))
  }

  @RequirePermission('workflow.approval.act', 'portals.client.act')
  @HttpCode(200)
  @Post('approvals/:station/act')
  async act(
    @Param('station') station: string,
    @Body(zodBody(actSchema)) body: ActInput,
    @Req() req: HttpRequest,
  ): Promise<ActResponse> {
    return notFoundOn404(() => createApprovalService().act(station, body, actorContextFrom(req)))
  }

  @RequirePermission('workflow.approval.reject', 'portals.client.act')
  @HttpCode(200)
  @Post('approvals/:subjectKind/:subjectRef/reject')
  async reject(
    @Param('subjectKind') subjectKind: ApprovalSubjectKind,
    @Param('subjectRef') subjectRef: string,
    @Body(zodBody(rejectSchema)) body: RejectInput,
    @Req() req: HttpRequest,
  ): Promise<RejectResponse> {
    return notFoundOn404(() => createApprovalService().reject(subjectKind, subjectRef, body, actorContextFrom(req)))
  }

  @RequirePermission('workflow.approval.read', 'portals.client.view')
  @Get('approvals/:subjectKind/:subjectRef/history')
  async history(
    @Param('subjectKind') subjectKind: ApprovalSubjectKind,
    @Param('subjectRef') subjectRef: string,
    @Query(zodBody(historyQuerySchema)) query: HistoryQuery,
    @Req() req: HttpRequest,
  ): Promise<HistoryResponse> {
    return notFoundOn404(async () => {
      const { principal } = requestScope(req)
      const legalEntityId = await subjectLegalEntityId(subjectKind, subjectRef)
      if (legalEntityId === undefined || legalEntityId !== principal.legalEntityId) {
        throw new Error(`${subjectKind} ${subjectRef} does not exist`)
      }
      return createApprovalService().history(subjectKind, subjectRef, query, actorContextFrom(req))
    })
  }
}
