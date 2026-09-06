import { Body, Controller, Post, Req, Res } from '@nestjs/common'
import { syncOutboxSchema, type SyncOutboxInput, type SyncOutboxReplayResponse } from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createSyncService } from './index.js'
import { writeContextFrom } from './sync-support.js'

/**
 * `POST /api/sync/outbox` — the offline replay (§2.15, P3-T13). THE ONE ROUTE this module
 * registers this wave: `GET /sync/reference-data`, `GET /sync/status` and the three PD-145
 * daily-sheet routes are P3-T26/T27's, and a route with no spec behind it is how a control
 * ends up present, green and dead (PD-179) — so they stay off `SyncModule`'s controller list.
 *
 * GUARDED BY `attendance.attendance_record.manage` (PD-187) — T-10's own screen code, and a
 * WRITE code `internal_auditor` is denied. Not a new sync-specific code: `permission-
 * coverage.spec.ts` goes red on any `<module>.<entity>.<action>` string with no row in
 * `matrix.ts`, which this lane may not edit.
 *
 * STATUS (PD-178): `201` when the request wrote at least one NEW `sync_outbox_receipt` row
 * — whatever that receipt's own result — and `200` only when every command in the batch was
 * already receipted (a resend, entirely `duplicate`). This is about the RECEIPT, never about
 * an `attendance_record`: a first-time command that applies nothing and only queues a
 * conflict still creates a receipt, so it is `201`. `@HttpCode` is route metadata and cannot
 * vary per response (the landed pattern is `rostering/cycle.controller.ts`), so the status is
 * set at runtime via `@Res({ passthrough: true })`.
 */
@Controller('sync')
export class SyncController {
  @RequirePermission('attendance.attendance_record.manage')
  @Post('outbox')
  async outbox(
    @Body(zodBody(syncOutboxSchema)) body: SyncOutboxInput,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<SyncOutboxReplayResponse> {
    const result = await createSyncService().replayOutbox(
      body,
      writeContextFrom(req),
      requestScope(req),
    )
    const wroteANewReceipt = result.rows.some((row) => row.result !== 'duplicate')
    response.status(wroteANewReceipt ? 201 : 200)
    // CONVENTIONS §4:74 — every money-producing response carries `trace_id`; `WriteContext`
    // has no trace id of its own, so the server's own provenance (`req.traceId`,
    // `bootstrap.ts`'s request-context middleware) is stamped on here rather than inside the
    // service, which has no access to the HTTP request at all.
    return { ...result, trace_id: req.traceId }
  }
}
