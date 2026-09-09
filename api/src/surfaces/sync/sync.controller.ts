import { Body, Controller, Get, Post, Query, Req, Res } from '@nestjs/common'
import {
  syncOutboxSchema,
  syncReferenceDataQuerySchema,
  syncStatusQuerySchema,
  type SyncOutboxInput,
  type SyncOutboxReplayResponse,
  type SyncReferenceDataQuery,
  type SyncReferenceSliceResponse,
  type SyncStatusQuery,
  type SyncStatusResponse,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createSyncService } from './index.js'
import { writeContextFrom } from './sync-support.js'

/**
 * `POST /api/sync/outbox` — the offline replay (§2.15, P3-T13); `GET /api/sync/reference-data`
 * — the reference slice (§2.15:414, P3-T26); `GET /api/sync/status` — the tablet's status
 * read (§4:471, P3-T27, PD-327). The three PD-145 daily-sheet routes are a SIBLING
 * controller (`DailySheetsController`, registered alongside this one on `SyncModule`) —
 * `0305` is one migration but this controller's own noun is `sync`, not `daily-sheets`.
 *
 * `GET /sync/status`'S GUARD is `attendance.sync_status.read` ALONE (PD-322): `useSyncStatus`
 * has one caller (T-11), so — unlike the slice's pair below — this route takes one code.
 *
 * THE SLICE'S GUARD is `attendance.attendance_record.manage` OR
 * `attendance.sync_status.read`, OR-ed at the door exactly as the outbox's pair below is
 * (`permission.guard.ts:137`, PD-305): T-10 holds the first and T-11 the second
 * (`screens.ts:110-111`), and both call this route. `syncReferenceDataQuerySchema`'s own
 * preprocessor coerces `covers_days=7` off the URL before Zod sees it (PD-300), the same
 * shape `grid.controller.ts`'s `grid()` handler uses.
 *
 * THE OUTBOX IS GUARDED BY `attendance.attendance_record.manage` OR `attendance.adjustment.create`
 * (PD-187/PD-210/PD-211) — neither is new: both are T-10's/T-11's own codes, already rows in
 * `matrix.ts:282-284`, and `permission-coverage.spec.ts` goes red on any
 * `<module>.<entity>.<action>` string with no row there, which this lane may not edit. The two
 * codes here are OR-ed at the door (`permission.guard.ts:137`, the flip/paste pattern —
 * `flip.controller.ts:44-52`, `paste.controller.ts:81`) so a session holding EITHER reaches the
 * handler; `sync.service.ts`'s `replayOutbox` then PRE-SCANS the whole batch, before any
 * command is dispatched and before any write, for which of the two each command actually
 * needs (PD-211) — a `manual_entry` needs `manage`, an `adjustment` needs
 * `adjustment.create`, exactly as `PUT /attendance/{id}` would demand online. If the pre-scan
 * finds ANY command the session may not perform, the WHOLE request is refused with `403
 * PermissionDenied` naming the missing code — never a receipted `rejected` row (PD-283:
 * `sync_outbox_receipt.idempotency_key` is write-once under a client-chosen key with no
 * DELETE grant, so a receipted refusal would burn the key and silently lose the command once
 * a permitted session resent it). Nothing in the batch is applied and nothing is written; the
 * tablet keeps its outbox intact and may resend once entitled.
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
  @RequirePermission('attendance.attendance_record.manage', 'attendance.sync_status.read')
  @Get('reference-data')
  async referenceData(
    @Query(zodBody(syncReferenceDataQuerySchema)) query: SyncReferenceDataQuery,
    @Req() req: HttpRequest,
  ): Promise<SyncReferenceSliceResponse> {
    return await createSyncService().referenceSlice(requestScope(req), query)
  }

  @RequirePermission('attendance.sync_status.read')
  @Get('status')
  async status(
    @Query(zodBody(syncStatusQuerySchema)) query: SyncStatusQuery,
    @Req() req: HttpRequest,
  ): Promise<SyncStatusResponse> {
    return await createSyncService().status(requestScope(req), query)
  }

  @RequirePermission('attendance.attendance_record.manage', 'attendance.adjustment.create')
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
