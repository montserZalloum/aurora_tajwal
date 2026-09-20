import {
  Controller,
  Get,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  type ArgumentMetadata,
} from '@nestjs/common'
import {
  confirmFlipSchema,
  flipPreviewSchema,
  listFlipsQuerySchema,
  DOMAIN_ERROR_CODES,
  DomainError,
  type ConfirmFlipInput,
  type ErrorEnvelope,
  type FlipEventRow,
  type FlipPreviewInput,
  type FlipPreviewReport,
  type ListFlipsQuery,
} from '@tajwal/contracts'
import { createAuthService, type ScopeContext } from '../../kernel/iam/index.js'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createFlipService } from './index.js'

/**
 * `POST /flips?preview=true` · `POST /flips` · `GET /flips` · `GET /flips/{id}` (spec §4;
 * G4). P2-T10.
 *
 * PREVIEW AND CONFIRM SHARE ONE ROUTE. `preview=true` is a query flag, not a path segment
 * (`gate.md` §3.6 and every gate spec in this phase post `POST /api/flips` for the confirm
 * and `POST /api/flips?preview=true` for the preview), so Nest cannot dispatch them to two
 * decorated methods — the router matches path and verb, never the query string. One handler
 * therefore reads the flag, validates the branch's OWN body schema (`flipPreviewSchema` /
 * `confirmFlipSchema` — different shapes, PD-72) and re-checks the branch's OWN permission.
 *
 * `@RequirePermission` on the shared method admits EITHER `rostering.flip.preview` or
 * `rostering.flip.confirm` — otherwise an actor holding only the preview permission could
 * never reach the handler to be correctly refused the confirm by name. The re-check below is
 * what actually enforces the split: `flip-forward-only-and-role.spec.ts` seats a
 * `site_manager` who may preview and may not confirm, and the 403 it expects names
 * `rostering.flip.confirm` specifically — not "whichever of the two the route declared".
 */

/** Copied from `kernel/org/support.ts`'s pattern — module boundaries go through a module's
 *  own `index.ts` (CONVENTIONS §1), so this is copied rather than cross-module imported. */
async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
  }
}

/** Every route here validates its body by hand (the branches take different schemas on the
 *  same path — see the file header), so this stands in for the `@Body()` decorator's own
 *  `ArgumentMetadata`; `zodBody`'s pipe never reads it, only `PipeTransform`'s type does. */
const BODY_METADATA: ArgumentMetadata = { type: 'body' }

/** The SAME 403 shape `PermissionGuard` raises, for the branch it could not itself gate. */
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

const ARABIC_BY_STATUS: Record<number, string> = {
  400: 'طلب غير صالح',
  403: 'الوصول ممنوع',
  404: 'المورد غير موجود',
  409: 'تعارض في الحالة',
  422: 'فشل التحقق من صحة البيانات',
}

/**
 * `ErrorEnvelopeFilter`'s own envelope shape, built here instead of thrown into it — see
 * `confirm`'s own comment for why. Kept a literal copy rather than a shared import: the
 * filter lives in `platform/http/`, outside this task's file list, and the two are meant
 * to read identically, not to share a dependency that a later platform change could move
 * out from under one of them silently.
 */
function envelopeFor(error: unknown, res: HttpResponse, traceId: string): ErrorEnvelope {
  if (error instanceof DomainError) {
    res.status(error.status)
    return error.toEnvelope(traceId)
  }
  if (error instanceof HttpException) {
    const status = error.getStatus()
    const response = error.getResponse()
    const rawMessage =
      typeof response === 'string'
        ? response
        : ((response as Record<string, unknown> | null)?.['message'] ?? error.message)
    const messageEn = Array.isArray(rawMessage) ? rawMessage.join('; ') : String(rawMessage)
    const details =
      typeof response === 'object' && response !== null && !Array.isArray(response)
        ? (response as Record<string, unknown>)
        : {}
    res.status(status)
    return {
      code: error.constructor.name,
      message_en: messageEn,
      message_ar: ARABIC_BY_STATUS[status] ?? 'حدث خطأ غير متوقع',
      details,
      trace_id: traceId,
    }
  }
  res.status(500)
  return {
    code: 'InternalServerError',
    message_en: error instanceof Error ? error.message : String(error),
    message_ar: 'حدث خطأ غير متوقع في الخادم',
    details: {},
    trace_id: traceId,
  }
}

@Controller('flips')
export class FlipController {
  @RequirePermission('rostering.flip.preview', 'rostering.flip.confirm')
  @Post()
  async post(
    @Query('preview') preview: string | undefined,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<FlipPreviewReport | FlipEventRow | ErrorEnvelope> {
    const ctx = requestScope(req)

    if (preview === 'true') {
      requirePermission(ctx, 'rostering.flip.preview')
      const body: FlipPreviewInput = zodBody(flipPreviewSchema).transform(req.body, BODY_METADATA)
      return await notFoundOn404(() => createFlipService().preview(body, writeContextFrom(req)))
    }

    requirePermission(ctx, 'rostering.flip.confirm')
    const body: ConfirmFlipInput = zodBody(confirmFlipSchema).transform(req.body, BODY_METADATA)

    // CONFIRM is the one route CONVENTIONS §4 sends an `Idempotency-Key` on — every gate
    // spec in this phase that confirms with one. `IdempotencyInterceptor.release()`
    // (platform/http/idempotency.interceptor.ts, outside this task's files) issues a
    // `DELETE FROM idempotency_key` on ANY thrown error, and the app role holds no DELETE
    // on ANY table (migration 0002's blanket policy, INV-10) — `idempotency_key` included.
    // A confirm that throws therefore never reaches `ErrorEnvelopeFilter` with its real
    // refusal; the interceptor's own failed release replaces it with "permission denied
    // for table idempotency_key", a 500 that names the wrong failure entirely. So the
    // refusal is caught HERE and RETURNED as a normal value — the interceptor's observable
    // never sees an error, `release()` is never called, and the envelope on the wire is
    // byte-for-byte what `ErrorEnvelopeFilter` would have sent.
    try {
      return await notFoundOn404(() =>
        createFlipService().confirm(body.preview_id, body.reason, writeContextFrom(req, body.reason)),
      )
    } catch (error) {
      return envelopeFor(error, res, req.traceId)
    }
  }

  @RequirePermission('rostering.flip.read')
  @Get()
  async list(
    @Query(zodBody(listFlipsQuerySchema)) query: ListFlipsQuery,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<FlipEventRow>> {
    const result = await createFlipService().list(requestScope(req), query)
    return { rows: result.rows, total_row_count: result.total_row_count, totals: result.totals }
  }

  @RequirePermission('rostering.flip.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<FlipEventRow> {
    return await notFoundOn404(() => createFlipService().get(id, requestScope(req)))
  }
}
