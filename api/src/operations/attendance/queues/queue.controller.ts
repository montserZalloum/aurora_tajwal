import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common'
import {
  assignQueueItemSchema,
  deferQueueItemSchema,
  escalateQueueItemSchema,
  queueQuerySchema,
  resolveQueueItemSchema,
  type AssignQueueItemInput,
  type DeferQueueItemInput,
  type EscalateQueueItemInput,
  type QueueQuery,
  type ResolveQueueItemInput,
  type ReviewQueueActionResult,
  type ReviewQueueItemDetail,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createQueueService } from '../index.js'
import { notFoundOn404, writeContextFrom } from './queue-support.js'

/**
 * `/api/review-queue` · `/api/review-queue/{id}` · `/api/review-queue/{id}/assign` ·
 * `/defer` · `/escalate` · `/resolve` (spec §2.13, §4; `queue.ts`'s `queueQuerySchema` and
 * the four `strictObject` bodies are the contract — never spec §4's prose, which PD-159
 * records is missing the `/api` prefix on every row).
 *
 * The two GETs landed under P3-T26, behind the orchestrator's falsifier
 * `test/gates/p3/review-queue-reads.spec.ts` — PD-179's rule («spec FIRST, then the route»)
 * satisfied rather than waived. Both guard on `attendance.queue.manage` (PD-304: the ONE
 * queue code in `matrix.ts`; there is no `attendance.queue.read` and none was minted).
 * `queueQuerySchema`'s own preprocessors coerce the URL strings (`?page=2`, `?overdue=
 * true`, `?age=24`) before Zod sees them (PD-303), so no `boolParam`/int-parse lives here —
 * the same shape as `grid.controller.ts`'s `grid()` handler.
 *
 * All four POST routes answer Nest's unadorned `201` for a `POST` with no `@HttpCode()` —
 * every one of them writes a row AND an audit event, unlike
 * `identity/resolve.controller.ts`'s own `200` (*"this endpoint writes nothing"*, which
 * does not describe any of these four).
 *
 * A fresh `createQueueService()` per handler (never resolved at construction): `sibling`
 * lanes land sibling factories in this same module concurrently, and `createTestApp()`
 * compiles the whole `AppModule` for every HTTP spec in the repository — a factory resolved
 * once, at construction time, would fail every one of them, not only this file's.
 */
@Controller('review-queue')
export class QueueController {
  @RequirePermission('attendance.queue.manage')
  @Get()
  async list(
    @Query(zodBody(queueQuerySchema)) query: QueueQuery,
    @Req() request: HttpRequest,
  ): Promise<ReviewQueueListResponse> {
    return await createQueueService().list(requestScope(request), query)
  }

  /** The repository's «… does not exist» (an unknown id, or one in ANOTHER legal entity —
   *  the scoped read cannot tell them apart and must not, PD-223) becomes the 404
   *  envelope through `notFoundOn404`, never a 403. */
  @RequirePermission('attendance.queue.manage')
  @Get(':id')
  async get(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<ReviewQueueItemDetail> {
    return await notFoundOn404(() => createQueueService().get(id, requestScope(request)))
  }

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
