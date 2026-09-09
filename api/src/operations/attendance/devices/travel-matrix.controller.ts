import { Body, Controller, Get, Put, Query, Req } from '@nestjs/common'
import {
  putTravelMatrixSchema,
  travelMatrixQuerySchema,
  type PutTravelMatrixInput,
  type TravelMatrixQuery,
  type TravelMatrixResponse,
  type TravelMatrixWriteResult,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createTravelMatrixService } from '../index.js'
import { notFoundOn404 } from './devices-support.js'
import type { TravelMatrixWriteContext } from './travel-matrix.service.js'

/**
 * `GET`/`PUT /api/travel-matrix` (A-20, PD-222/PD-223, P3-T31 PD-216/PD-331).
 *
 * Answers Nest's unadorned `200` for both — a `@Put()` with no `@HttpCode()`
 * (`rostering/assignment.controller.ts:43`'s own landed precedent for a PUT that writes and
 * answers with no decorator; unlike `identity/merge/merge.controller.ts`'s `preview` route,
 * `:107-113`, this route's `200` needs no such argument, it is simply Nest's default on a
 * `preview: false` call that DOES write) and a `@Get()` with no decorator either.
 *
 * A fresh `createTravelMatrixService()` per handler, never resolved at construction -
 * `queues/queue.controller.ts`'s own reasoning: `createTestApp()` compiles the whole
 * `AppModule` once per HTTP spec file, and a factory resolved at construction time would
 * fail every spec in the repository the moment a sibling factory in this module still
 * throws.
 */
@Controller('travel-matrix')
export class TravelMatrixController {
  @RequirePermission('attendance.travel_matrix.manage')
  @Get()
  async get(
    @Query(zodBody(travelMatrixQuerySchema)) query: TravelMatrixQuery,
    @Req() request: HttpRequest,
  ): Promise<TravelMatrixResponse> {
    return await createTravelMatrixService().get(requestScope(request), query)
  }

  @RequirePermission('attendance.travel_matrix.manage')
  @Put()
  async put(
    @Body(zodBody(putTravelMatrixSchema)) body: PutTravelMatrixInput,
    @Req() request: HttpRequest,
  ): Promise<TravelMatrixWriteResult> {
    const scope = requestScope(request)
    const ctx: TravelMatrixWriteContext = {
      actorId: scope.principal.userAccountId,
      actorRole: scope.principal.roles[0] ?? '',
      realm: scope.principal.realm,
      requestId: request.requestId,
      ip: request.ip,
      legalEntityId: scope.principal.legalEntityId,
    }
    return await notFoundOn404(() => createTravelMatrixService().put(body, ctx))
  }
}
