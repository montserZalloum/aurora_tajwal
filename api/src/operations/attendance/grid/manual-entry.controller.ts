import { Body, Controller, HttpCode, Param, Post, Put, Req } from '@nestjs/common'
import {
  acceptOutOfRosterSchema,
  adjustRecordSchema,
  manualEntrySchema,
  postAdjustmentSchema,
  putRecordSegmentsSchema,
  type AcceptOutOfRosterInput,
  type AdjustRecordInput,
  type AttendanceWriteResult,
  type ManualEntryInput,
  type PostAdjustmentInput,
  type PutRecordSegmentsInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createGridService } from '../index.js'
import { notFoundOn404 } from './grid-support.js'
import {
  postAdjustment,
  type PostAdjustmentResult,
} from '../segments/conflict-resolution.service.js'
import {
  putRecordSegments,
  type PutRecordSegmentsResult,
} from '../segments/segment-write.service.js'
import type { ManualEntryWriteContext } from './manual-entry.service.js'

/**
 * `/api/attendance/manual` · `/api/attendance/{id}` (PUT) ·
 * `/api/attendance/{id}/accept-out-of-roster` (spec §2.11, §4; P3-T11b).
 *
 * ONLY these three routes — `grid.controller.ts` (T11a) carries the two GETs,
 * `paste.controller.ts` (T11c) the paste surface; all three register in
 * `attendance-grid.module.ts`'s own `controllers` array.
 *
 * `POST /manual` is body-scoped (`contract_id`), never by id — the same legal-entity
 * predicate `offline-capture.ts`'s `selectContract` already applies, so it needs no tenancy
 * probe of its own (§4's tenancy section). It still goes through `notFoundOn404` (D6): a
 * foreign or unknown `contract_id` reaches `selectContract`'s own "… does not exist" throw,
 * and the module already answers a by-id-shaped miss with 404 everywhere else — the 409's own
 * message ("already exists") never contains that substring, so it is unaffected. `PUT /:id`
 * and `POST /:id/accept-out-of-roster` ARE by id and are the two routes
 * `tenancy-probe.spec.ts` probes: both go through the same wrapper, which turns the service's
 * scoped "… does not exist" into a 404, never a 403 (PD-223).
 *
 * Status codes (PD-209): `POST /manual` → Nest's unadorned 201 (no `@HttpCode`); `PUT /:id`
 * → Nest's unadorned 200 for a `@Put()` with none either; `POST /:id/accept-out-of-roster`
 * needs an EXPLICIT `@HttpCode(200)` — without it Nest answers 201 for a `@Post()`, and
 * `idempotency.interceptor.ts:30-40` would then replay that wrong status on every retry.
 *
 * Permission codes (PD-210): `manual` and `accept-out-of-roster` → `manage`; `PUT` →
 * `adjustment.create` — `record.ts:703-704`'s "`adjustment` is null on the create and accept
 * paths" is why the first two are not adjustment writes.
 *
 * A fresh `createGridService()` per handler, never resolved at construction —
 * `queue.controller.ts`'s own reasoning (`createTestApp()` compiles the whole `AppModule`
 * once per HTTP spec file).
 */
@Controller('attendance')
export class ManualEntryController {
  @RequirePermission('attendance.attendance_record.manage', 'workflow.approval.act')
  @Post('manual')
  async manual(
    @Body(zodBody(manualEntrySchema)) body: ManualEntryInput,
    @Req() request: HttpRequest,
  ): Promise<AttendanceWriteResult> {
    return await notFoundOn404(() => createGridService().manualEntry(body, writeContext(request)))
  }

  @RequirePermission('attendance.adjustment.create', 'workflow.approval.act')
  @Put(':id')
  async adjust(
    @Param('id') id: string,
    @Body(zodBody(adjustRecordSchema)) body: AdjustRecordInput,
    @Req() request: HttpRequest,
  ): Promise<AttendanceWriteResult> {
    return await notFoundOn404(() => createGridService().adjust(id, body, writeContext(request)))
  }

  /**
   * `PUT /attendance/{id}/segments` (WS-D) — the act that changes WHICH SEGMENTS an existing
   * day holds. A split shift discovered after the fact, or a typed morning beside a device
   * afternoon, both land here; the create endpoint cannot express either, because the
   * one-record-per-contract-day key answers its second call with 409.
   *
   * `attendance.adjustment.create` rather than `manage`, for the same reason `POST /{id}/
   * adjustments` carries it: R8 moved the RULE but not the authority, and correcting the
   * hours of a day a supervisor already wrote is the same act as adjusting them.
   *
   * `@HttpCode(200)` is explicit — a retry must replay 200, not Nest's 201 default
   * (`idempotency.interceptor.ts:30-40`).
   */
  @RequirePermission('attendance.adjustment.create', 'workflow.approval.act')
  @HttpCode(200)
  @Put(':id/segments')
  async putSegments(
    @Param('id') id: string,
    @Body(zodBody(putRecordSegmentsSchema)) body: PutRecordSegmentsInput,
    @Req() request: HttpRequest,
  ): Promise<PutRecordSegmentsResult> {
    return await notFoundOn404(() =>
      putRecordSegments(
        id,
        body,
        writeContext(request),
        requestScope(request).principal.legalEntityId,
        // PD-654: the writer asks «may this, and under whose authority?» itself. The guard above
        // is deliberately coarse — it admits EITHER code so a returned station holder is not
        // refused for lacking the attendance permission — so the day-scoped half of the answer has
        // to be asked here, where the scopes are.
        requestScope(request),
      ),
    )
  }

  /**
   * `POST /attendance/{id}/adjustments` — PD-673 R8's endpoint, and the one
   * `PUT /attendance/{id}`'s `to_seconds` arm is superseded BY.
   *
   * THE `PUT` ARM STAYS. R8 supersedes PD-615's RULE, not the route: the arm is still
   * accepted (deprecated) so a client built against the old contract keeps working, and WS-F
   * removes it. What changed is what a raise MEANS inside it — see
   * `manual-entry.service.ts`'s own header for the two sentences that moved.
   *
   * `attendance.adjustment.create` is the SAME permission the `PUT` arm carries, because
   * R8 moves the rule and not the authority: a discretion and a correction-of-typed-hours
   * were always the same act on the same screen (T-8), and splitting the permission would
   * mean an operator who may raise hours under the old contract may not raise them under the
   * new one.
   *
   * `@HttpCode(200)` is explicit for the reason `idempotency.interceptor.ts:30-40` gives on
   * `accept-out-of-roster`: a retry must replay 200, not Nest's 201 default.
   */
  @RequirePermission('attendance.adjustment.create', 'workflow.approval.act')
  @HttpCode(200)
  @Post(':id/adjustments')
  async postAdjustment(
    @Param('id') id: string,
    @Body(zodBody(postAdjustmentSchema)) body: PostAdjustmentInput,
    @Req() request: HttpRequest,
  ): Promise<PostAdjustmentResult> {
    return await notFoundOn404(() =>
      postAdjustment(id, body, writeContext(request), requestScope(request)),
    )
  }

  @RequirePermission('attendance.attendance_record.manage', 'workflow.approval.act')
  @HttpCode(200)
  @Post(':id/accept-out-of-roster')
  async acceptOutOfRoster(
    @Param('id') id: string,
    @Body(zodBody(acceptOutOfRosterSchema)) body: AcceptOutOfRosterInput,
    @Req() request: HttpRequest,
  ): Promise<AttendanceWriteResult> {
    return await notFoundOn404(() =>
      createGridService().acceptOutOfRoster(id, body, writeContext(request)),
    )
  }
}

/** `travel-matrix.controller.ts`'s own inline pattern, copied: the `ScopeContext` the
 *  `SessionGuard` already built, reshaped into the `WriteContext` (widened with
 *  `legalEntityId`) every write below needs. */
function writeContext(request: HttpRequest): ManualEntryWriteContext {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    scope,
    provenance: 'grid',
  }
}
