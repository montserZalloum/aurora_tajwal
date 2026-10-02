import { Body, Controller, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import {
  applyPasteSchema,
  pasteSchema,
  suggestQuerySchema,
  DOMAIN_ERROR_CODES,
  DomainError,
  type ApplyPasteInput,
  type PasteApplyResult,
  type PasteDiffPreview,
  type PasteInput,
  type SuggestQuery,
  type SuggestResponse,
} from '@tajwal/contracts'
import { createAuthService, type ScopeContext } from '../../../kernel/iam/index.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createPasteService, createSuggestService } from '../index.js'
import { notFoundOn404 } from './grid-support.js'
import type { ManualEntryWriteContext } from './manual-entry.service.js'
import { pasteDiffPermissionNeeds } from './paste.service.js'

/**
 * `/api/attendance/suggest` · `/api/attendance/paste` · `/api/attendance/paste/{diff_id}/apply`
 * (spec §2.10, §2.12, §4; P3-T11c). ONLY these three routes — `grid.controller.ts` (T11a)
 * carries the two GETs, `manual-entry.controller.ts` (T11b) the from-to write surface; all
 * three register in `attendance-grid.module.ts`'s own `controllers` array.
 *
 * Status codes (PD-209): all three answer `200`, including apply whether it adjusts or
 * creates — the diff's own per-row `created` flag carries the distinction the status cannot.
 * Every handler below needs an EXPLICIT `@HttpCode(200)`; without it Nest answers 201 for a
 * bare `@Post()` and `idempotency.interceptor.ts` would replay that wrong status forever.
 *
 * Permission codes (PD-210): `suggest` → `attendance.attendance_record.read` (`grid.ts:595`
 * — "IT WRITES NOTHING" — the one genuinely ambiguous cell, ruled `.read` rather than an
 * action code); `paste` (the preview) → `attendance.attendance_record.manage`, because it
 * MINTS the `diff_id` apply spends, not because paste is "a supervisor tool" (a screen fact,
 * inadmissible as a route ruling). `apply` takes the FLIP-CONTROLLER PATTERN
 * (`flip.controller.ts:44-52, :147, :157-162`, whose header states the reason verbatim): the
 * `@RequirePermission` below admits EITHER code so an actor holding only one can still reach
 * the handler to be correctly refused the other by name, and `pasteDiffPermissionNeeds` below
 * RE-CHECKS BY HAND — INDEPENDENTLY — which codes this diff's `change` rows actually need
 * (PD-275): a diff mixing an adjust-path cell and a create-path cell needs BOTH codes, not
 * whichever the diff "mostly" contains, so `manage` and `adjustment.create` are each checked
 * on their own `if`, never as an either/or. `manage` alone would turn `matrix.ts:1252-1256`'s
 * segregation into a bulk bypass; `adjustment.create` alone would deny an all-new-cells paste;
 * an any-of check with no re-check is `manage` in disguise (`permission.guard.ts:137` only
 * ever widens). A missing/expired/foreign diff needs `null` from `pasteDiffPermissionNeeds` —
 * the re-check is skipped entirely and `apply`'s own 404 answers, so the permission layer is
 * never the reason a foreign caller is refused (PD-223).
 *
 * A fresh `createSuggestService()`/`createPasteService()` per handler, never resolved at
 * construction — `queue.controller.ts`'s own reasoning (`createTestApp()` compiles the whole
 * `AppModule` once per HTTP spec file).
 */
@Controller('attendance')
export class PasteController {
  @RequirePermission('attendance.attendance_record.read')
  @HttpCode(200)
  @Post('suggest')
  async suggest(
    @Query(zodBody(suggestQuerySchema)) query: SuggestQuery,
    @Req() request: HttpRequest,
  ): Promise<SuggestResponse> {
    return await createSuggestService().suggest(requestScope(request), query)
  }

  @RequirePermission('attendance.attendance_record.manage', 'workflow.approval.act')
  @HttpCode(200)
  @Post('paste')
  async paste(
    @Body(zodBody(pasteSchema)) body: PasteInput,
    @Req() request: HttpRequest,
  ): Promise<PasteDiffPreview> {
    const scope = requestScope(request)
    return await notFoundOn404(() => createPasteService().preview(body, writeContext(request, scope), scope))
  }

  @RequirePermission(
    'attendance.attendance_record.manage',
    'attendance.adjustment.create',
    'workflow.approval.act',
  )
  @HttpCode(200)
  @Post('paste/:diff_id/apply')
  async apply(
    @Param('diff_id') diffId: string,
    @Body(zodBody(applyPasteSchema)) body: ApplyPasteInput,
    @Req() request: HttpRequest,
  ): Promise<PasteApplyResult> {
    const scope = requestScope(request)
    const needs = pasteDiffPermissionNeeds(diffId, scope.principal.legalEntityId)
    if (needs && !createAuthService().can(scope.principal, 'workflow.approval.act')) {
      if (needs.needsAdjust) requirePermission(scope, 'attendance.adjustment.create')
      if (needs.needsManage) requirePermission(scope, 'attendance.attendance_record.manage')
    }
    return await notFoundOn404(() => createPasteService().apply(diffId, body, writeContext(request, scope), scope))
  }
}

/** `flip.controller.ts`'s own `requirePermission` — the SAME 403 shape `PermissionGuard`
 *  raises, for the branch the class decorator alone could not gate. */
function requirePermission(ctx: ScopeContext, code: string): void {
  if (createAuthService().can(ctx.principal, code)) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: `this action requires one of: ${code}`,
    details: { required: [code] },
  })
}

/** `manual-entry.controller.ts`'s own inline pattern, copied: the `ScopeContext` the
 *  `SessionGuard` already built, reshaped into the `WriteContext` (widened with
 *  `legalEntityId`) every write below needs. Takes the caller's own `scope` rather than
 *  re-deriving it — each handler above builds it once and passes it both here and to the
 *  service's own `scope` parameter (PD-264), never two independent reads of the same
 *  session. */
function writeContext(request: HttpRequest, scope: ScopeContext): ManualEntryWriteContext {
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    scope,
    provenance: 'paste',
  }
}
