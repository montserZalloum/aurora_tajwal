import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  advanceListQuerySchema,
  advanceInstallmentsQuerySchema,
  approveAdvanceSchema,
  createAdvanceSchema,
  createAdvanceWindowSchema,
  disburseAdvanceSchema,
  advanceRecoveryStageSchema,
  advanceWriteOffSchema,
  openAdvanceRecoverySchema,
  rescheduleAdvanceSchema,
  reviewAdvanceSchema,
  voucherAdvanceSchema,
  type AdvanceInstallmentsResponse,
  type AdvanceInstallmentsQuery,
  type AdvanceListQuery,
  type AdvanceListResponse,
  type AdvanceReconciliationResponse,
  type AdvanceRecoveryResponse,
  type AdvanceResponse,
  type ApproveAdvanceInput,
  type CreateAdvanceInput,
  type CreateAdvanceWindowInput,
  type DisburseAdvanceInput,
  type OpenAdvanceRecoveryInput,
  type RescheduleAdvanceInput,
  type ReviewAdvanceInput,
  type VoucherAdvanceInput,
  type AdvanceRecoveryStageInput,
  type AdvanceWriteOffInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  createAdvanceReconciliationService,
  createAdvanceRecoveryService,
  createAdvanceService,
} from './index.js'
import { hasAdvanceReconciliationScope } from './advances/reconciliation.js'

/**
 * P5-T11 — the advances HTTP surface (spec §4; FR-PAY-10, BR-12, INV-17).
 *
 * Permissions: request `payroll.advance.request`, review `payroll.advance.review`,
 * approve `payroll.advance.approve`, voucher `payroll.advance.voucher`, disburse
 * `payroll.advance.disburse`, reads `payroll.advance.read`, recovery
 * `payroll.advance.recovery`, write-off `payroll.advance.write_off` (sensitive).
 *
 * TENANCY (CONVENTIONS §5, PD-164): `POST /advances/{id}/*` addresses an entity-scoped
 * row by id, so the write context carries the caller's `legal_entity_id` and a
 * foreign-entity row is the SAME does-not-exist a missing id is — 404 in the envelope,
 * never 403. H4's second-entity probe drives `/advances/{id}/voucher`.
 *
 * The window route guards `payroll.advance.request`: the window defines WHEN a request
 * line may be filed, so the requester's permission covers opening it (the matrix has no
 * separate window code). The recovery route opens a recovery on the NAMED advance.
 */
@Controller()
export class PayrollAdvanceController {
  @RequirePermission('payroll.advance.request')
  @Post('advance-windows')
  async openWindow(
    @Body(zodBody(createAdvanceWindowSchema)) body: CreateAdvanceWindowInput,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return createAdvanceService().openWindow(body, writeContextFor(request))
  }

  @RequirePermission('payroll.advance.request')
  @Post('advances')
  async request(
    @Body(zodBody(createAdvanceSchema)) body: CreateAdvanceInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceResponse> {
    return notFound(() => createAdvanceService().request(body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.review')
  @Post('advances/:id/review')
  async review(
    @Param('id') id: string,
    @Body(zodBody(reviewAdvanceSchema)) body: ReviewAdvanceInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceResponse> {
    return notFound(() => createAdvanceService().review(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.approve')
  @Post('advances/:id/approve')
  async approve(
    @Param('id') id: string,
    @Body(zodBody(approveAdvanceSchema)) body: ApproveAdvanceInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceResponse> {
    return notFound(() => createAdvanceService().approve(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.voucher')
  @Post('advances/:id/voucher')
  async voucher(
    @Param('id') id: string,
    @Body(zodBody(voucherAdvanceSchema)) body: VoucherAdvanceInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceResponse> {
    return notFound(() => createAdvanceService().voucher(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.disburse')
  @Post('advances/:id/disburse')
  async disburse(
    @Param('id') id: string,
    @Body(zodBody(disburseAdvanceSchema)) body: DisburseAdvanceInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceResponse> {
    return notFound(() => createAdvanceService().disburse(id, body, writeContextFor(request)))
  }

  /**
   * Gap E2E-R02-007 — reschedule the unpaid instalments on future open months. This
   * changes deductions on an approved/disbursed advance, so it is guarded by
   * `payroll.advance.approve` (the authority that owns the advance's terms), never the
   * requester's own `payroll.advance.request`. A foreign-entity or missing id is the same
   * does-not-exist a missing id is.
   */
  @RequirePermission('payroll.advance.approve')
  @Post('advances/:id/reschedule')
  async reschedule(
    @Param('id') id: string,
    @Body(zodBody(rescheduleAdvanceSchema)) body: RescheduleAdvanceInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceResponse> {
    return notFound(() => createAdvanceService().reschedule(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.read')
  @Get('advances')
  async list(
    @Query(zodBody(advanceListQuerySchema)) query: AdvanceListQuery,
    @Req() request: HttpRequest,
  ): Promise<AdvanceListResponse> {
    return createAdvanceService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.advance.read')
  @Get('advances/reconciliation')
  async reconciliation(
    @Query('cycle') cycle: string,
    @Req() request: HttpRequest,
  ): Promise<AdvanceReconciliationResponse> {
    return createAdvanceReconciliationService().reconcile(requestScope(request), cycle, { raiseQueueItems: false })
  }

  @RequirePermission('payroll.advance.recovery')
  @Post('advances/reconciliation')
  async reconcileNow(
    @Query('cycle') cycle: string | undefined,
    @Req() request: HttpRequest,
  ): Promise<AdvanceReconciliationResponse> {
    const scope = requestScope(request)
    if (!(await hasAdvanceReconciliationScope(scope, cycle))) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'اختر دورة رواتب أو فترة شهرية صحيحة للمطابقة',
        messageEn: 'a valid pay cycle or YYYY-MM period is required for explicit reconciliation',
        details: { cycle: cycle ?? null },
      })
    }
    return createAdvanceReconciliationService().reconcile(scope, cycle!, { raiseQueueItems: true })
  }

  @RequirePermission('payroll.advance.read')
  @Get('advances/:id/installments')
  async installments(
    @Param('id') id: string,
    @Query(zodBody(advanceInstallmentsQuerySchema)) query: AdvanceInstallmentsQuery,
    @Req() request: HttpRequest,
  ): Promise<AdvanceInstallmentsResponse> {
    return notFound(() => createAdvanceService().installments(requestScope(request), id, query))
  }

  @RequirePermission('payroll.advance.recovery')
  @Post('advances/:id/recovery')
  async openRecovery(
    @Param('id') id: string,
    @Body(zodBody(openAdvanceRecoverySchema)) body: OpenAdvanceRecoveryInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceRecoveryResponse> {
    return notFound(() => createAdvanceRecoveryService().open(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.recovery')
  @Post('advances/:id/recovery/stage')
  async stage(
    @Param('id') id: string,
    @Body(zodBody(advanceRecoveryStageSchema)) body: AdvanceRecoveryStageInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceRecoveryResponse> {
    return notFound(() => createAdvanceRecoveryService().stage(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.advance.write_off')
  @Post('advances/:id/recovery/write-off')
  async writeOff(
    @Param('id') id: string,
    @Body(zodBody(advanceWriteOffSchema)) body: AdvanceWriteOffInput,
    @Req() request: HttpRequest,
  ): Promise<AdvanceRecoveryResponse> {
    return notFound(() => createAdvanceRecoveryService().writeOff(id, body, writeContextFor(request)))
  }
}

/** A foreign-entity or missing id is a 404 in the envelope, never a 403. */
async function notFound<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (
      !(error instanceof DomainError) &&
      error instanceof Error &&
      error.message.includes('does not exist')
    ) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function writeContextFor(request: HttpRequest): WriteContext & { legalEntityId: string } {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}
