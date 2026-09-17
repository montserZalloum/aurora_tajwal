import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  createInternalTransferSchema,
  internalTransfersQuerySchema,
  voidInternalTransferSchema,
  type CreateInternalTransferInput,
  type InternalTransferPreviewResponse,
  type InternalTransferResponse,
  type InternalTransfersQuery,
  type InternalTransfersResponse,
  type VoidInternalTransferInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createInternalTransferService } from './index.js'

/**
 * P5-T14 — the internal-transfer HTTP surface (spec §4, §2.15; IR-8, BR-18).
 *
 * Permissions (authz matrix): `payroll.transfer.write` for preview/create/void — the
 * draft and the refusal to proceed; `payroll.transfer.apply` for apply, which is
 * SENSITIVE because applying zeroes the source's payable and is the one act that moves
 * money between payroll objects.
 *
 * TENANCY (CONVENTIONS §5, PD-164): apply/void address a transfer by id, so the write
 * context carries the caller's `legal_entity_id` and a foreign-entity row is the SAME
 * does-not-exist a missing id is — 404 in the envelope, never 403.
 */
@Controller()
export class PayrollTransferController {
  /**
   * P5-FIX-01 — `GET /internal-transfers?person=&period=` (PD-94). Guarded by
   * `payroll.transfer.write`: the authz matrix has NO `payroll.transfer.read` code, and
   * the task forbids inventing one.
   */
  @RequirePermission('payroll.transfer.write')
  @Get('internal-transfers')
  async list(
    @Query(zodBody(internalTransfersQuerySchema)) query: InternalTransfersQuery,
    @Req() request: HttpRequest,
  ): Promise<InternalTransfersResponse> {
    return createInternalTransferService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.transfer.write')
  @Post('internal-transfers/preview')
  async preview(
    @Body(zodBody(createInternalTransferSchema)) body: CreateInternalTransferInput,
    @Req() request: HttpRequest,
  ): Promise<InternalTransferPreviewResponse> {
    return notFound(() => createInternalTransferService().preview(body, requestScope(request)))
  }

  @RequirePermission('payroll.transfer.write')
  @Post('internal-transfers')
  async create(
    @Body(zodBody(createInternalTransferSchema)) body: CreateInternalTransferInput,
    @Req() request: HttpRequest,
  ): Promise<InternalTransferResponse> {
    return notFound(() => createInternalTransferService().create(body, writeContextFor(request)))
  }

  @RequirePermission('payroll.transfer.apply')
  @Post('internal-transfers/:id/apply')
  async apply(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<InternalTransferResponse> {
    return notFound(() => createInternalTransferService().apply(id, writeContextFor(request)))
  }

  @RequirePermission('payroll.transfer.write')
  @Post('internal-transfers/:id/void')
  async void(
    @Param('id') id: string,
    @Body(zodBody(voidInternalTransferSchema)) body: VoidInternalTransferInput,
    @Req() request: HttpRequest,
  ): Promise<InternalTransferResponse> {
    return notFound(() =>
      createInternalTransferService().void(id, body, writeContextFor(request)),
    )
  }
}

/** A foreign-entity or missing id is a 404 in the envelope, never a 403. */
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
