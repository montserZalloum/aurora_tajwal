import { Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  DomainError,
  eosQuerySchema,
  putTaxBracketsSchema,
  taxBracketsQuerySchema,
  terminatePreviewSchema,
  type EosAccrualResponse,
  type EosQuery,
  type PutTaxBracketsInput,
  type TaxBracketsQuery,
  type TaxBracketsResponse,
  type TerminatePreviewInput,
  type TerminatePreviewResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  createEosService,
  createIncomeTaxBracketService,
} from './index.js'

/**
 * P5-T12 — the tax and end-of-service HTTP surface (spec §4, §2.10, §2.11; E-10).
 *
 * FOUR routes:
 *   · `GET /tax-brackets?as_of=` — the entity's bracket set on the date.
 *   · `PUT /tax-brackets` — a new dated set (admin, sensitive).
 *   · `GET /eos/{person_id}?as_of=` — the accrual with its trace and `unconfirmed` badge.
 *   · `POST /eos/{person_id}/terminate` — the final-settlement preview (sensitive).
 *
 * PERMISSIONS. `payroll.tax.manage` gates BOTH tax routes: the matrix
 * (`api/test/authz/matrix.ts:356-357`) has no separate tax-read code, and the table is
 * a small admin surface. `payroll.eos.read` / `payroll.eos.terminate` are the E-10 pair.
 *
 * TENANCY. `GET`/`POST /eos/{person_id}` address a person through `scoped()`; a person
 * in a second legal entity is the SAME does-not-exist a missing id is — 404 in the
 * envelope, never 403 (CONVENTIONS §5, PD-164).
 */
@Controller()
export class PayrollTaxEosController {
  @RequirePermission('payroll.tax.manage')
  @Get('tax-brackets')
  async listTaxBrackets(
    @Query(zodBody(taxBracketsQuerySchema)) query: TaxBracketsQuery,
    @Req() request: HttpRequest,
  ): Promise<TaxBracketsResponse> {
    return createIncomeTaxBracketService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.tax.manage')
  @Put('tax-brackets')
  async putTaxBrackets(
    @Body(zodBody(putTaxBracketsSchema)) body: PutTaxBracketsInput,
    @Req() request: HttpRequest,
  ): Promise<TaxBracketsResponse> {
    return createIncomeTaxBracketService().put(body, writeContextFor(request))
  }

  @RequirePermission('payroll.eos.read')
  @Get('eos/:personId')
  async eos(
    @Param('personId') personId: string,
    @Query(zodBody(eosQuerySchema)) query: EosQuery,
    @Req() request: HttpRequest,
  ): Promise<EosAccrualResponse> {
    return notFound(() => createEosService().accrual(requestScope(request), personId, query))
  }

  @RequirePermission('payroll.eos.terminate')
  @Post('eos/:personId/terminate')
  async terminate(
    @Param('personId') personId: string,
    @Body(zodBody(terminatePreviewSchema)) body: TerminatePreviewInput,
    @Req() request: HttpRequest,
  ): Promise<TerminatePreviewResponse> {
    return notFound(() => createEosService().terminate(personId, body, writeContextFor(request)))
  }
}

/** A foreign-entity or missing person is a 404 in the envelope, never a 403. */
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
