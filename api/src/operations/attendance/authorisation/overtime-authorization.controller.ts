import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UploadedFile as FilePart, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  AUTHORIZATION_DOCUMENT_PART,
  DOMAIN_ERROR_CODES,
  DomainError,
  createAuthorizationSchema,
  listAuthorizationsQuerySchema,
  otPolicyReportQuerySchema,
  revokeAuthorizationSchema,
  unauthorisedOvertimeQuerySchema,
  type CreateAuthorizationInput,
  type CreateAuthorizationRequest,
  type ListAuthorizationsQuery,
  type OtPolicyReportQuery,
  type OtPolicyReportResponse,
  type OvertimeAuthorizationListResponse,
  type OvertimeAuthorizationRow,
  type OtRequesterOptionsResponse,
  type RevokeAuthorizationInput,
  type UnauthorisedOvertimeListResponse,
  type UnauthorisedOvertimeQuery,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { buildOvertimeAuthorizationService } from './overtime-authorization.service.js'
import { listOtRequesterOptions } from './requester-options.js'
import { otPolicyReport } from './policy-report.js'
import {
  assertCreateReferencesResolve,
  multipartPart,
  notFoundOn404,
  writeContextFrom,
  type AuthorisationWriteContext,
  type MultipartPart,
} from './authorisation-support.js'

/** British 's', American 'z' in the table name — the string this brief names exactly. */
const OT_AUTHORISATION_PERMISSION = 'attendance.ot_authorisation.manage'

/**
 * `/api/overtime-authorizations[/policy-report|/:id/revoke]` (spec §2.14, §4; P3-T10, P3-T28).
 *
 * FOUR ROUTES, the original three in their landed declaration order (PD-179) plus
 * `POST /:id/revoke` (PD-343), added once its falsifier existed (`overtime-routes.spec.ts`).
 * `GET /api/overtime/unauthorised` lives on the sibling `OvertimeController` below — a
 * different path root, the same permission and the same per-request service factory.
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

  /** A-17's minimal requester picker; `/users` keeps its IAM directory permission. */
  @RequirePermission(OT_AUTHORISATION_PERMISSION)
  @Get('requester-options')
  async requesterOptions(@Req() request: HttpRequest): Promise<OtRequesterOptionsResponse> {
    return listOtRequesterOptions(requestScope(request))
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

  /**
   * `POST /:id/revoke` (P3-T28, PD-343) — a STATUS CHANGE on an existing row answering 200,
   * never a delete (INV-10). The body is `revokeAuthorizationSchema`; the note it carries
   * lands on the row as `revoke_note` and on the one `audit_event` as `reason`
   * (`authorisation.ts:263-267` — 0303's UPDATE grant deliberately excludes `note`).
   *
   * `legalEntityId` is the SESSION principal's own entity, not a resolved reference's (unlike
   * `create` above): it scopes the service's locking read, so a foreign or missing id is the
   * one repository-style 404 `notFoundOn404` renders (`tenancy-probe.spec.ts`'s probe 10).
   */
  @RequirePermission(OT_AUTHORISATION_PERMISSION)
  @Post(':id/revoke')
  @HttpCode(200) // PD-343: an existing-row mutation answers 200 — Nest's POST default is 201.
  async revoke(
    @Param('id') id: string,
    @Body(zodBody(revokeAuthorizationSchema)) body: RevokeAuthorizationInput,
    @Req() request: HttpRequest,
  ): Promise<OvertimeAuthorizationRow> {
    const scope = requestScope(request)
    const writeCtx: AuthorisationWriteContext = {
      ...writeContextFrom(request),
      legalEntityId: scope.principal.legalEntityId,
    }
    return notFoundOn404(() => this.service().revoke(id, body, writeCtx))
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

/**
 * `/api/overtime` (P3-T28, PD-343) — the path root spec §2.14 gives the outstanding list.
 * Phase 3 registers exactly ONE route under it: `GET /overtime/unauthorised`, which validates
 * `unauthorisedOvertimeQuerySchema` in full (a missing `period` is the contract's 422) and
 * then returns the typed EMPTY list — `UnauthorisedOvertimeRow.unauthorised` is phase 4's
 * `day_classification.unauthorised_overtime_hours` and nowhere else (`authorisation.ts:
 * 417-426`), so no quantity is inferred from attendance records, ceilings or queue evidence.
 * Phase 4 replaces the service's empty reader with the queue/classification join without
 * this route's shape moving.
 */
@Controller('overtime')
export class OvertimeController {
  @RequirePermission(OT_AUTHORISATION_PERMISSION)
  @Get('unauthorised')
  async unauthorised(
    @Query(zodBody(unauthorisedOvertimeQuerySchema)) query: UnauthorisedOvertimeQuery,
    @Req() request: HttpRequest,
  ): Promise<UnauthorisedOvertimeListResponse> {
    // A fresh service per request, same as `OvertimeAuthorizationController` above.
    return buildOvertimeAuthorizationService({ objects: createLocalVolumeObjectStore() }).unauthorised(
      requestScope(request),
      query,
    )
  }
}
