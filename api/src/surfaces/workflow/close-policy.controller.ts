import { Body, Controller, Get, Param, Put, Query, Req } from '@nestjs/common'
import {
  type ClosePoliciesResponse,
  closePoliciesQuerySchema,
  updateClosePolicySchema,
  type ClosePoliciesQuery,
  type ClosePolicyRow,
  type UpdateClosePolicyInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createClosePolicyService } from './index.js'

/**
 * P6-T11 — `GET /close-policies?department_id=` · `PUT /close-policies/{id}` (spec §1.3,
 * §4). Both are governance reads/writes over `close_policy` (0605), never over a period —
 * the propose/approve/reopen/override-blocker routes stay on `PayrollPeriodController`
 * (phase 5's own surface, extended in place per PD-450/PD-460).
 */
@Controller('close-policies')
export class ClosePolicyController {
  @RequirePermission('workflow.close_policy.read')
  @Get()
  async list(
    @Query(zodBody(closePoliciesQuerySchema)) query: ClosePoliciesQuery,
  ): Promise<ClosePoliciesResponse> {
    return createClosePolicyService().list(query)
  }

  @RequirePermission('workflow.close_policy.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateClosePolicySchema)) body: UpdateClosePolicyInput,
    @Req() request: HttpRequest,
  ): Promise<ClosePolicyRow> {
    return createClosePolicyService().update(id, body, writeContextFor(request))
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
