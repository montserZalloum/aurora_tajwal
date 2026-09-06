import { Body, Controller, Put, Req } from '@nestjs/common'
import {
  putTravelMatrixSchema,
  type PutTravelMatrixInput,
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
 * `PUT /api/travel-matrix` only (A-20, PD-222/PD-223). `GET /travel-matrix` is P3-T31's
 * (PD-216) and is deliberately not registered here.
 *
 * Answers Nest's unadorned `200` for a `@Put()` with no `@HttpCode()` -
 * `rostering/assignment.controller.ts:43`'s own landed precedent for a PUT that writes and
 * answers with no decorator. Unlike `identity/merge/merge.controller.ts`'s `preview` route
 * (`200` because a preview writes nothing, `:107-113`), this route's `200` needs no such
 * argument: it is simply Nest's default, on a `preview: false` call that DOES write.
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
