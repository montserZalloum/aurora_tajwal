import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common'
import {
  coverageReadQuerySchema,
  profitabilityComputeRequestSchema,
  profitabilityReadQuerySchema,
  type CoverageReadQuery,
  type ProfitabilityComputeRequest,
  type ProfitabilityReadQuery,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createCoverageService, createProfitabilityService } from '../profitability.factories.js'

function writeContextFor(request: HttpRequest) {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? 'staff',
    realm: scope.principal.realm,
    requestId: request.requestId,
    legalEntityId: scope.principal.legalEntityId,
    scopeContext: scope,
  } as const
}

@Controller()
export class BillingProfitabilityController {
  @RequirePermission('billing.profitability.read')
  @Get('profitability')
  async readProfitability(
    @Query(zodBody(profitabilityReadQuerySchema)) query: ProfitabilityReadQuery,
    @Req() request: HttpRequest,
  ) {
    return createProfitabilityService().read(requestScope(request), query)
  }

  @RequirePermission('billing.profitability.compute')
  @Post('profitability/compute')
  async computeProfitability(
    @Body(zodBody(profitabilityComputeRequestSchema)) body: ProfitabilityComputeRequest,
    @Req() request: HttpRequest,
  ) {
    return createProfitabilityService().compute(body, writeContextFor(request))
  }

  @RequirePermission('billing.coverage.read')
  @Get('coverage-commitment')
  async readCoverage(
    @Query(zodBody(coverageReadQuerySchema)) query: CoverageReadQuery,
    @Req() request: HttpRequest,
  ) {
    return createCoverageService().read(requestScope(request), query)
  }
}
