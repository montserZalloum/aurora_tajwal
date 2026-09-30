import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  type ApprovalChainsResponse,
  actSchema,
  batchSchema,
  chainsQuerySchema,
  clientChainCoverageQuerySchema,
  clientPendingQuerySchema,
  historyQuerySchema,
  createApprovalChainSchema,
  resolveChainQuerySchema,
  rejectSchema,
  submitSchema,
  updateApprovalChainSchema,
  updateStationSchema,
  approvalQueueQuerySchema,
  approvalInboxQuerySchema,
  type ActInput,
  type ActResponse,
  type ApprovalChainWithStations,
  type ApprovalQueueQuery,
  type ApprovalQueueResponse,
  type ApprovalInboxQuery,
  type ApprovalInboxResponse,
  type ApprovalStationRow,
  type ApprovalSubjectKind,
  type BatchInput,
  type BatchResponse,
  type ChainsQuery,
  type ClientChainCoverageQuery,
  type ClientChainCoverageResponse,
  type ClientPendingQuery,
  type ClientPendingResponse,
  type CreateApprovalChainInput,
  type HistoryResponse,
  type HistoryQuery,
  type RejectInput,
  type RejectResponse,
  type ResolveChainQuery,
  type SubmitInput,
  type SubmitResponse,
  type UpdateApprovalChainInput,
  type UpdateStationInput,
  type DailySheetApprovalResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { clientPendingRead, subjectLegalEntityId } from './approval.service.js'
import { loadDepartmentSubjectContext } from './chain.service.js'
import { createApprovalService, createBatchService, createChainService, type ActorContext } from './index.js'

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
  @Get('approval-chains/coverage')
  async clientCoverage(
    @Query(zodBody(clientChainCoverageQuerySchema)) query: ClientChainCoverageQuery,
    @Req() req: HttpRequest,
  ): Promise<ClientChainCoverageResponse> {
    return createChainService().clientCoverage(query, requestScope(req).principal.legalEntityId)
  }

  @RequirePermission('workflow.approval.read', 'portals.client.view')
  @Get('approvals/inbox')
  async inbox(
    @Query(zodBody(approvalInboxQuerySchema)) query: ApprovalInboxQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalInboxResponse> {
    return createApprovalService().inbox(query, actorContextFrom(req))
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
  async resolve(@Query(zodBody(resolveChainQuerySchema)) query: ResolveChainQuery): Promise<ApprovalChainWithStations> {
    const context = await loadDepartmentSubjectContext(query.department_id)
    if (!context) throw new NotFoundException(`department ${query.department_id} does not exist`)
    const { chain } = await createChainService().resolve({
      legalEntityId: context.legalEntityId,
      departmentId: query.department_id,
      siteId: context.siteId,
      clientId: context.clientId,
      workPackageId: null,
      entryDate: query.date,
    }, undefined, true)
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
   * `GET /approvals/client/pending` (spec §2.6, §4, M2 case 5/6). Declared
   * BEFORE `:station/queue` (static path first is the house convention, even
   * though the two never actually collide — `queue`'s third segment is a
   * fixed literal 'queue', which 'pending' can never match). `ClientApproval
   * Service.pending` (`index.ts`) is P6-T04's and still throws `owedBy(...)`;
   * this route calls `approval.service.ts`'s own `clientPendingRead` directly
   * — the brief's own words: "the aging/escalation half is T09's, this is the
   * read."
   */
  @RequirePermission('workflow.approval.read', 'portals.client.view')
  @Get('approvals/client/pending')
  async clientPending(
    @Query(zodBody(clientPendingQuerySchema)) query: ClientPendingQuery,
    @Req() req: HttpRequest,
  ): Promise<ClientPendingResponse> {
    return clientPendingRead(query, requestScope(req))
  }

  /**
   * `POST /approvals/submit` (P6-FIX-03; spec §2.2: "submit (creator, or automatic
   * for آلي/مقترح)"). The OTHER production producer of spec §2.2's `captured → submit
   * → in_chain @ first station` — the daily-sheet SIGN path is the first
   * (`sync`'s `dailySheetSignedHooks`, `subscriptions/sign.ts`). Declared as a
   * STATIC path, same convention `clientPending` above documents (never collides
   * with `:station/...` — `submit` names no station segment).
   *
   * TENANCY (CONVENTIONS §5): `ApprovalService.submit` carries no `ActorContext`/
   * `ScopeContext` of its own (`index.ts`'s signature — it is also called from
   * INTERNAL producers that have already resolved their own subjects), so this
   * route checks every named `subject_ref` against the caller's own
   * `legal_entity_id` BEFORE calling it — `subjectLegalEntityId`, the SAME
   * per-subject tenancy read `history()` below already reuses for its own
   * id-addressed check ("the actor's own scope must cover the records'
   * department" collapses to this: `ActorContext` carries only
   * `legalEntityId`, the one scope fact `queue()` above checks for a staff
   * actor too). A foreign or unknown subject reads as 404, never 403 — M1
   * 10a–c's rule, applied here.
   *
   * Idempotent like every other write (`IdempotencyInterceptor` is global,
   * `batch()`'s own comment above) — no per-route wiring needed.
   */
  @RequirePermission('workflow.approval.act')
  @HttpCode(200)
  @Post('approvals/submit')
  async submit(
    @Body(zodBody(submitSchema)) body: SubmitInput,
    @Req() req: HttpRequest,
  ): Promise<SubmitResponse> {
    const actor = actorContextFrom(req)
    for (const subjectRef of body.subject_refs) {
      const legalEntityId = await subjectLegalEntityId(body.subject_kind, subjectRef)
      if (legalEntityId === undefined || legalEntityId !== actor.legalEntityId) {
        throw new NotFoundException(`${body.subject_kind} ${subjectRef} does not exist`)
      }
    }
    return createApprovalService().submit(body.subject_refs, writeContextFrom(req))
  }

  @RequirePermission('workflow.approval.read', 'portals.client.view')
  @Get('approvals/:station/queue')
  async queue(
    @Param('station') station: string,
    @Query(zodBody(approvalQueueQuerySchema)) query: ApprovalQueueQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalQueueResponse> {
    return notFoundOn404(() => createApprovalService().queue(station, query, actorContextFrom(req)))
  }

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
    const { principal } = requestScope(req)
    const legalEntityId = await subjectLegalEntityId(subjectKind, subjectRef)
    if (legalEntityId === undefined || legalEntityId !== principal.legalEntityId) {
      throw new NotFoundException(`${subjectKind} ${subjectRef} does not exist`)
    }
    return createApprovalService().history(subjectKind, subjectRef, query)
  }
}
