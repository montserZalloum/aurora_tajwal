import { Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createSettlementComponentInputSchema,
  settlementComponentsListQuerySchema,
  updateSettlementComponentInputSchema,
  DomainError,
  settlementComponentDecisionSchema,
  type SettlementComponentDecision,
  type CreateSettlementComponentInput,
  type SettlementComponentsListQuery,
  type SettlementComponentsListResponse,
  type UpdateSettlementComponentInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createSettlementComponentService } from './index.js'
import type { SettlementComponentWriteContext } from './allowances/components.service.js'

/**
 * `/api/settlement-components` — P-7's typed, signed فروقات (spec §2.13, §4; FR-PAY-8).
 *
 * Two routes, gated by `payroll.settlement_component.write`:
 *   · `POST /`      — create a `settlement_component` line on the named payslip.
 *   · `PUT /{id}`   — edit a component line's amount/category/reason only.
 *
 * The category is an A-6 lookup id; a value that is not a row is refused 422 (the
 * `settlement-components-typed` spec's free-text negative control). A foreign entity's
 * payslip/line is the SAME does-not-exist a missing id is, because every read is scoped
 * by the caller's legal entity (`scoped()`), never a 403 (PD-164).
 */
@Controller('settlement-components')
export class PayrollComponentController {
  @RequirePermission('payroll.override.approve')
  @Post(':id/approve')
  async approve(
    @Param('id') id: string,
    @Body(zodBody(settlementComponentDecisionSchema)) body: SettlementComponentDecision,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFoundOn404(() => createSettlementComponentService().approve(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.settlement_component.write')
  @Post(':id/cancel')
  async cancel(
    @Param('id') id: string,
    @Body(zodBody(settlementComponentDecisionSchema)) body: SettlementComponentDecision,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFoundOn404(() => createSettlementComponentService().cancel(id, body, writeContextFor(request)))
  }
  /**
   * P5-FIX-01 — `GET /settlement-components?person=&period=` (PD-94). Guarded by
   * `payroll.settlement_component.write`: the authz matrix has NO `…component.read`
   * code and the task forbids inventing one, so the module's existing read door is
   * the write code that already gates every component route.
   */
  @RequirePermission('payroll.settlement_component.write')
  @Get()
  async list(
    @Query(zodBody(settlementComponentsListQuerySchema)) query: SettlementComponentsListQuery,
    @Req() request: HttpRequest,
  ): Promise<SettlementComponentsListResponse> {
    return createSettlementComponentService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.settlement_component.write')
  @Post()
  async create(
    @Body(zodBody(createSettlementComponentInputSchema)) body: CreateSettlementComponentInput,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFoundOn404(() => createSettlementComponentService().create(body, writeContextFor(request)))
  }

  @RequirePermission('payroll.settlement_component.write')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateSettlementComponentInputSchema)) body: UpdateSettlementComponentInput,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFoundOn404(() =>
      createSettlementComponentService().update(id, body, writeContextFor(request)),
    )
  }
}

/** The `WriteContext` every write uses, carrying the caller's legal entity for tenancy. */
function writeContextFor(request: HttpRequest): SettlementComponentWriteContext {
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

/**
 * A row in another legal entity is the same does-not-exist a missing row is: `scoped()`
 * finds no row for either, and the answer is 404 in the error envelope — never 403
 * (the tenancy probe asserts the code `NotFoundException`).
 */
async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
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
