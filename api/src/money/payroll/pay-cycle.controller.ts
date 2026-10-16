import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common'
import {
  addPayCycleParticipantSchema,
  closePayCycleByDecisionSchema,
  createPayCycleSchema,
  payCycleAdvanceWindowsQuerySchema,
  payCyclesQuerySchema,
  updatePayCycleSchema,
  type AddPayCycleParticipantInput,
  type ClosePayCycleByDecisionInput,
  type CreatePayCycleInput,
  type PayCycleHalvesResponse,
  type PayCycleAdvanceWindowsQuery,
  type PayCycleAdvanceWindowsResponse,
  type PayCycleParticipantsResponse,
  type PayCycleResponse,
  type PayCyclesQuery,
  type PayCyclesResponse,
  type UpdatePayCycleInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createPayCycleService } from './index.js'

/**
 * P5-T17 — the free-date cycle HTTP surface (spec §4; FR-PAY-16).
 *
 * Routes: `POST /pay-cycles`, `PUT /pay-cycles/{id}`,
 * `POST /pay-cycles/{id}/participants`, `POST /pay-cycles/{id}/close-by-decision`,
 * `GET /pay-cycles` (PD-421), `GET /pay-cycles/{id}/halves`.
 *
 * Permissions (authz matrix): `payroll.cycle.manage` for the writes — declaring a cycle,
 * editing it, adding its population, closing it by decision; `payroll.cycle.read` for the
 * halves table (P-9: the screen is gated on the read code even though it also writes).
 *
 * TENANCY (CONVENTIONS §5, PD-191). Every `/pay-cycles/{id}/*` route addresses an
 * entity-scoped row by id; the service reads it through `scoped()`, so a foreign-entity id
 * is the SAME does-not-exist a missing id is — 404 in the envelope, never 403.
 */
@Controller()
export class PayCycleController {
  @RequirePermission('payroll.cycle.manage')
  @Post('pay-cycles')
  async create(
    @Body(zodBody(createPayCycleSchema)) body: CreatePayCycleInput,
    @Req() request: HttpRequest,
  ): Promise<PayCycleResponse> {
    return createPayCycleService().create(body, writeContextFor(request))
  }

  @RequirePermission('payroll.cycle.manage')
  @Put('pay-cycles/:id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updatePayCycleSchema)) body: UpdatePayCycleInput,
    @Req() request: HttpRequest,
  ): Promise<PayCycleResponse> {
    return notFound(() => createPayCycleService().update(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.cycle.manage')
  @Post('pay-cycles/:id/participants')
  async addParticipant(
    @Param('id') id: string,
    @Body(zodBody(addPayCycleParticipantSchema)) body: AddPayCycleParticipantInput,
    @Req() request: HttpRequest,
  ): Promise<PayCycleParticipantsResponse> {
    return notFound(() => createPayCycleService().addParticipant(id, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.cycle.manage')
  @HttpCode(200)
  @Post('pay-cycles/:id/close-by-decision')
  async closeByDecision(
    @Param('id') id: string,
    @Body(zodBody(closePayCycleByDecisionSchema)) body: ClosePayCycleByDecisionInput,
    @Req() request: HttpRequest,
  ): Promise<PayCycleResponse> {
    return notFound(() => createPayCycleService().closeByDecision(id, body, writeContextFor(request)))
  }

  /**
   * PD-421 — `GET /pay-cycles?status=&from=&to=`: the entity's cycles in the one list
   * envelope (PD-94). The read spec §4 never named; the screen hooks call it.
   */
  @RequirePermission('payroll.cycle.read')
  @Get('pay-cycles')
  async list(
    @Query(zodBody(payCyclesQuerySchema)) query: PayCyclesQuery,
    @Req() request: HttpRequest,
  ): Promise<PayCyclesResponse> {
    return createPayCycleService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.cycle.read')
  @Get('pay-cycles/advance-windows')
  async advanceWindows(
    @Query(zodBody(payCycleAdvanceWindowsQuerySchema)) query: PayCycleAdvanceWindowsQuery,
    @Req() request: HttpRequest,
  ): Promise<PayCycleAdvanceWindowsResponse> {
    return createPayCycleService().advanceWindows(requestScope(request), query)
  }

  @RequirePermission('payroll.cycle.read')
  @Get('pay-cycles/:id/halves')
  async halves(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<PayCycleHalvesResponse> {
    return notFound(() => createPayCycleService().halves(requestScope(request), id))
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
