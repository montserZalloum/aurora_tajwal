import { Body, Controller, Param, Post, Req } from '@nestjs/common'
import {
  assignQueueItemSchema,
  deferQueueItemSchema,
  escalateQueueItemSchema,
  resolveQueueItemSchema,
  type AssignQueueItemInput,
  type DeferQueueItemInput,
  type EscalateQueueItemInput,
  type ResolveQueueItemInput,
  type ReviewQueueActionResult,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createQueueService } from '../index.js'
import { notFoundOn404, writeContextFrom } from './queue-support.js'

/**
 * `/api/review-queue/{id}/assign` · `/defer` · `/escalate` · `/resolve` (spec §2.13, §4;
 * `queue.ts`'s four `strictObject` bodies are the contract — never spec §4's prose, which
 * PD-159 records is missing the `/api` prefix on every row).
 *
 * `GET /review-queue` and `GET /review-queue/{id}` are DELIBERATELY NOT REGISTERED here
 * (PD-179): no api spec asserts either, and P3-T26 owes the falsifying gate spec first.
 * `QueueService.list`/`.get` exist on the interface and are exercised by nothing until then.
 *
 * All four routes answer Nest's unadorned `201` for a `POST` with no `@HttpCode()` — every
 * one of them writes a row AND an audit event, unlike `identity/resolve.controller.ts`'s own
 * `200` (*"this endpoint writes nothing"*, which does not describe any of these four).
 *
 * A fresh `createQueueService()` per handler (never resolved at construction): `sibling`
 * lanes land sibling factories in this same module concurrently, and `createTestApp()`
 * compiles the whole `AppModule` for every HTTP spec in the repository — a factory resolved
 * once, at construction time, would fail every one of them, not only this file's.
 */
@Controller('review-queue')
export class QueueController {
  @RequirePermission('attendance.queue.manage')
  @Post(':id/assign')
  async assign(
    @Param('id') id: string,
    @Body(zodBody(assignQueueItemSchema)) body: AssignQueueItemInput,
    @Req() request: HttpRequest,
  ): Promise<ReviewQueueActionResult> {
    return await notFoundOn404(() =>
      createQueueService().assign(id, body, writeContextFrom(request)),
    )
  }

  @RequirePermission('attendance.queue.manage')
  @Post(':id/defer')
  async defer(
    @Param('id') id: string,
    @Body(zodBody(deferQueueItemSchema)) body: DeferQueueItemInput,
    @Req() request: HttpRequest,
  ): Promise<ReviewQueueActionResult> {
    return await notFoundOn404(() =>
      createQueueService().defer(id, body, writeContextFrom(request)),
    )
  }

  /** `{}` — a `strictObject` with no fields IS the contract (queue.ts:545): who an item
   *  escalates to is `queue_sla.escalates_to_role`, never a client-named target. */
  @RequirePermission('attendance.queue.manage')
  @Post(':id/escalate')
  async escalate(
    @Param('id') id: string,
    @Body(zodBody(escalateQueueItemSchema)) body: EscalateQueueItemInput,
    @Req() request: HttpRequest,
  ): Promise<ReviewQueueActionResult> {
    return await notFoundOn404(() =>
      createQueueService().escalate(id, body, writeContextFrom(request)),
    )
  }

  /** The 422 for a `resolution_kind` inadmissible for this item's own `kind` is a
   *  `DomainError` the SERVICE raises (PD-112) — not caught specially here, so it reaches
   *  `ErrorEnvelopeFilter` and answers with `InadmissibleResolutionDetails` in `details`. */
  @RequirePermission('attendance.queue.manage')
  @Post(':id/resolve')
  async resolve(
    @Param('id') id: string,
    @Body(zodBody(resolveQueueItemSchema)) body: ResolveQueueItemInput,
    @Req() request: HttpRequest,
  ): Promise<ReviewQueueActionResult> {
    return await notFoundOn404(() =>
      createQueueService().resolve(id, body, writeContextFrom(request)),
    )
  }
}
