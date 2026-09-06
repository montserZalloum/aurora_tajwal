import { Body, Controller, Get, Post, Query, Req, UploadedFile as FilePart, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  AUTHORIZATION_DOCUMENT_PART,
  DOMAIN_ERROR_CODES,
  DomainError,
  createAuthorizationSchema,
  listAuthorizationsQuerySchema,
  otPolicyReportQuerySchema,
  type CreateAuthorizationInput,
  type CreateAuthorizationRequest,
  type ListAuthorizationsQuery,
  type OtPolicyReportQuery,
  type OtPolicyReportResponse,
  type OvertimeAuthorizationListResponse,
  type OvertimeAuthorizationRow,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { buildOvertimeAuthorizationService } from './overtime-authorization.service.js'
import { otPolicyReport } from './policy-report.js'
import {
  assertCreateReferencesResolve,
  multipartPart,
  writeContextFrom,
  type AuthorisationWriteContext,
  type MultipartPart,
} from './authorisation-support.js'

/** British 's', American 'z' in the table name — the string this brief names exactly. */
const OT_AUTHORISATION_PERMISSION = 'attendance.ot_authorisation.manage'

/**
 * `/api/overtime-authorizations[/policy-report]` (spec §2.14, §4; P3-T10).
 *
 * REGISTERS EXACTLY THREE ROUTES (PD-179): `POST /`, `GET /`, `GET /policy-report`.
 * `POST /:id/revoke` and `GET /api/overtime/unauthorised` are P3-T26/P3-T28's own falsifiers
 * to write first — `attendance-import.module.ts`'s own ruling: "a route with no spec behind it
 * is how a control ends up present, green and dead." `OvertimeAuthorizationService` still
 * declares `revoke`/`unauthorised` (the interface lives in `../index.ts`, not this lane's to
 * edit) but this controller never reaches either.
 *
 * A FRESH SERVICE PER REQUEST (`unresolved-badge.controller.ts`'s own precedent): `createTestApp()`
 * compiles the whole `AppModule` for every HTTP spec in the repository, so a factory resolved
 * at construction time takes every one of them down at bootstrap, not just this lane's.
 */
@Controller('overtime-authorizations')
export class OvertimeAuthorizationController {
  private service() {
    return buildOvertimeAuthorizationService({ objects: createLocalVolumeObjectStore() })
  }

  /**
   * Multipart `POST /` (PRD-INV-21). THREE refusals fire here, in this order, ALL before the
   * transaction opens and before any object-store write (domain constraints 2 and 3; P3-T10
   * REWORK item 1 and item 3 add the third):
   *
   *   1. `multipartPart()` — 422 when the `AUTHORIZATION_DOCUMENT_PART` part is missing.
   *   2. Segregation of duties (§7.3, `0303:80`'s second line of defence) — 409 when
   *      `requested_by` equals the SESSION's own account, compared here rather than left to
   *      the CHECK, because a 23514 arriving after a successful object-store write leaves an
   *      orphan in the bucket that no row will ever name.
   *   3. `assertCreateReferencesResolve()` — 422 when `scope_ref` names no row in the table
   *      `OT_SCOPE_REF_TARGET` maps its `scope_kind` to, when `department_id` or
   *      `reason_code_id` name no row, or when a `department_period` scope's `scope_ref`
   *      disagrees with `department_id` (0303's own FKs and its
   *      `overtime_authorization_department_scope_agrees` CHECK, restated here for the same
   *      reason as item 2: those three would otherwise fire as a 23503/23514 AFTER the
   *      document is already on the volume).
   *
   * `Idempotency-Key` is ACCEPTED and never required (domain constraint 1, PD-185/PD-97): the
   * platform's `IdempotencyInterceptor` is what implements "accepts", so this handler only
   * reads the header when present and fills the empty string otherwise —
   * `CreateAuthorizationRequest.idempotency_key` is non-optional because the CONTROLLER always
   * fills it, never because a caller must send one.
   */
  @RequirePermission(OT_AUTHORISATION_PERMISSION)
  @Post()
  @UseInterceptors(FileInterceptor(AUTHORIZATION_DOCUMENT_PART))
  async create(
    @Body(zodBody(createAuthorizationSchema)) body: CreateAuthorizationInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
  ): Promise<OvertimeAuthorizationRow> {
    const document = multipartPart(file)

    const scope = requestScope(request)
    if (body.requested_by === scope.principal.userAccountId) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.SegregationOfDuties,
        status: 409,
        messageAr: 'لا يجوز أن يكون طالب الساعات الإضافية هو نفسه من يعتمدها',
        messageEn:
          'requested_by must not be the authorising account — a supervisor may not approve his own overtime',
        details: { requested_by: body.requested_by },
      })
    }

    // Item 1 and item 3 (P3-T10 REWORK): the FKs and the CHECK 0303 would otherwise only
    // enforce AFTER `objects.put()` — see this method's own doc comment. Scoped by `scope`
    // (P3-FIX-06): a department/scope_ref/reason_code in another legal entity resolves to
    // NOTHING here, the same "does not exist" a genuinely missing id gets.
    const { legalEntityId } = await assertCreateReferencesResolve(body, scope)

    const idempotencyHeader = request.headers['idempotency-key']
    const command: CreateAuthorizationRequest = {
      body,
      document,
      authorised_by: scope.principal.userAccountId,
      idempotency_key: typeof idempotencyHeader === 'string' ? idempotencyHeader : '',
    }
    // `legalEntityId` bound EXPLICITLY (P3-FIX-06) — the resolved department's own entity,
    // never `overtime_authorization.legal_entity_id`'s column DEFAULT.
    const writeCtx: AuthorisationWriteContext = { ...writeContextFrom(request), legalEntityId }
    return this.service().create(command, writeCtx)
  }

  /** `GET /` — the filter is `department`, never `department_id`, and never spec.md §4's
   *  `?scope=&period=` shorthand (PD-159: the contract wins over stale prose). */
  @RequirePermission(OT_AUTHORISATION_PERMISSION)
  @Get()
  async list(
    @Query(zodBody(listAuthorizationsQuerySchema)) query: ListAuthorizationsQuery,
    @Req() request: HttpRequest,
  ): Promise<OvertimeAuthorizationListResponse> {
    return this.service().list(requestScope(request), query)
  }

  /** `GET /policy-report?period=` (PD-145) — the `not_required` section of the completeness
   *  report. `otPolicyReportQuerySchema` is UNPAGED on purpose (`authorisation.ts:709-713`). */
  @RequirePermission(OT_AUTHORISATION_PERMISSION)
  @Get('policy-report')
  async policyReport(
    @Query(zodBody(otPolicyReportQuerySchema)) query: OtPolicyReportQuery,
    @Req() request: HttpRequest,
  ): Promise<OtPolicyReportResponse> {
    return otPolicyReport(requestScope(request), query.period)
  }
}
