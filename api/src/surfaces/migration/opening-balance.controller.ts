import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Req } from '@nestjs/common'
import {
  closeOpeningBalanceBatchRequestSchema,
  createOpeningBalanceBatchRequestSchema,
  explainControlTotalRequestSchema,
  openingBalancePlanCreateSchema,
  openingBalancePasteRequestSchema,
  applyOpeningBalancePasteRequestSchema,
  supplyControlTotalsRequestSchema,
  verifyOpeningBalancePlanRequestSchema,
  voidOpeningBalanceBatchRequestSchema,
  voidOpeningBalancePlanRequestSchema,
  type CloseOpeningBalanceBatchRequest,
  type CreateOpeningBalanceBatchRequest,
  type ExplainControlTotalRequest,
  type MigrationControlTotalRow,
  type OpeningBalanceBatchDetailResponse,
  type OpeningBalanceBatchRow,
  type OpeningBalanceBatchesResponse,
  type OpeningBalancePlanCreate,
  type OpeningBalancePlanRow,
  type OpeningBalancePasteRequest,
  type OpeningBalanceReconciliationResponse,
  type ApplyOpeningBalancePasteRequest,
  type PostOpeningBalanceBatchResponse,
  type SupplyControlTotalsRequest,
  type VerifyOpeningBalancePlanRequest,
  type VoidOpeningBalanceBatchRequest,
  type VoidOpeningBalancePlanRequest,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
  createOpeningBalanceExplanationService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalancePasteService,
  createOpeningBalanceReconciliationService,
  createOpeningBalanceVerificationService,
} from './index.js'

function writeContextFor(request: HttpRequest, reason?: string): WriteContext & {
  legalEntityId: string
  permissions: readonly string[]
  scopeContext: ReturnType<typeof requestScope>
} {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    reason,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    permissions: scope.principal.permissions,
    scopeContext: scope,
  }
}

async function notFound<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/** Opening-balance entry, review, reconciliation and posting (Phase 8 §2.5/§4, R-14). */
@Controller()
export class OpeningBalanceController {
  @RequirePermission('payroll.opening_balance.manage')
  @Get('opening-balances/batches')
  list(@Req() request: HttpRequest): Promise<OpeningBalanceBatchesResponse> {
    return createOpeningBalanceBatchService().list(requestScope(request))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches')
  open(
    @Body(zodBody(createOpeningBalanceBatchRequestSchema)) body: CreateOpeningBalanceBatchRequest,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalanceBatchRow> {
    return createOpeningBalanceBatchService().open(body, writeContextFor(request))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Get('opening-balances/batches/:id')
  get(@Param('id') id: string, @Req() request: HttpRequest): Promise<OpeningBalanceBatchDetailResponse> {
    return notFound(() => createOpeningBalanceBatchService().get(id, requestScope(request)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches/:id/plans')
  createPlan(
    @Param('id') batchId: string,
    @Body(zodBody(openingBalancePlanCreateSchema)) body: OpeningBalancePlanCreate,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalancePlanRow> {
    return notFound(() => createOpeningBalancePlanService().create(batchId, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches/:id/paste')
  paste(
    @Param('id') batchId: string,
    @Body(zodBody(openingBalancePasteRequestSchema)) body: OpeningBalancePasteRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createOpeningBalancePasteService().diff(batchId, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches/:id/paste/:diffId/apply')
  applyPaste(
    @Param('id') batchId: string,
    @Param('diffId') diffId: string,
    @Body(zodBody(applyOpeningBalancePasteRequestSchema)) body: ApplyOpeningBalancePasteRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createOpeningBalancePasteService().apply(diffId, body, writeContextFor(request), batchId))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Put('opening-balances/plans/:id')
  updatePlan(
    @Param('id') id: string,
    @Body(zodBody(openingBalancePlanCreateSchema)) body: OpeningBalancePlanCreate,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalancePlanRow> {
    return notFound(() => createOpeningBalancePlanService().update(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.opening_balance.verify')
  @HttpCode(200)
  @Post('opening-balances/plans/:id/verify')
  verifyPlan(
    @Param('id') id: string,
    @Body(zodBody(verifyOpeningBalancePlanRequestSchema)) body: VerifyOpeningBalancePlanRequest,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalancePlanRow> {
    return notFound(() => createOpeningBalanceVerificationService().verify(id, body, writeContextFor(request, body.note ?? undefined)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/plans/:id/void')
  voidPlan(
    @Param('id') id: string,
    @Body(zodBody(voidOpeningBalancePlanRequestSchema)) body: VoidOpeningBalancePlanRequest,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalancePlanRow> {
    return notFound(() => createOpeningBalancePlanService().void(id, body, writeContextFor(request, body.note)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches/:id/void')
  voidBatch(
    @Param('id') id: string,
    @Body(zodBody(voidOpeningBalanceBatchRequestSchema)) body: VoidOpeningBalanceBatchRequest,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalanceBatchRow> {
    return notFound(() => createOpeningBalanceBatchService().void(id, body, writeContextFor(request, body.note)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Get('opening-balances/batches/:id/control-totals')
  listControlTotals(@Param('id') id: string, @Req() request: HttpRequest): Promise<MigrationControlTotalRow[]> {
    return notFound(() => createMigrationControlTotalService().list(id, requestScope(request)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Put('opening-balances/batches/:id/control-totals')
  supplyControlTotals(
    @Param('id') id: string,
    @Body(zodBody(supplyControlTotalsRequestSchema)) body: SupplyControlTotalsRequest,
    @Req() request: HttpRequest,
  ): Promise<MigrationControlTotalRow[]> {
    return notFound(() => createMigrationControlTotalService().supply(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches/:id/reconcile')
  reconcile(@Param('id') id: string, @Req() request: HttpRequest): Promise<MigrationControlTotalRow[]> {
    return notFound(() => createOpeningBalanceReconciliationService().reconcile(id, requestScope(request)))
  }

  @RequirePermission('payroll.opening_balance.explain')
  @HttpCode(200)
  @Post('opening-balances/batches/:id/control-totals/:key/explain')
  explain(
    @Param('id') id: string,
    @Param('key') key: string,
    @Body(zodBody(explainControlTotalRequestSchema)) body: ExplainControlTotalRequest,
    @Req() request: HttpRequest,
  ): Promise<MigrationControlTotalRow> {
    return notFound(() => createOpeningBalanceExplanationService().explain(id, key, body, writeContextFor(request, body.note)))
  }

  @RequirePermission('payroll.opening_balance.post', 'payroll.opening_balance.internal_close')
  @Post('opening-balances/batches/:id/post')
  post(@Param('id') id: string, @Body(zodBody(closeOpeningBalanceBatchRequestSchema)) body: CloseOpeningBalanceBatchRequest, @Req() request: HttpRequest): Promise<PostOpeningBalanceBatchResponse> {
    return notFound(() => createOpeningBalancePostingService().post(id, writeContextFor(request, body.reason ?? undefined)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Get('opening-balances/batches/:id/reconciliation')
  reconciliation(@Param('id') id: string, @Req() request: HttpRequest): Promise<OpeningBalanceReconciliationResponse> {
    return notFound(() => createMigrationControlTotalService().reconciliation(id, requestScope(request)))
  }

  @RequirePermission('payroll.opening_balance.manage')
  @Post('opening-balances/batches/:id/close')
  close(
    @Param('id') id: string,
    @Body(zodBody(closeOpeningBalanceBatchRequestSchema)) body: CloseOpeningBalanceBatchRequest,
    @Req() request: HttpRequest,
  ): Promise<OpeningBalanceBatchRow> {
    return notFound(() => createOpeningBalanceBatchService().close(id, body, writeContextFor(request, body.reason ?? undefined)))
  }
}
