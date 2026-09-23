import { NotFoundException } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import type { UploadedFile } from '../../../kernel/identity/onboarding/index.js'

/**
 * The handful of things every controller in this directory needs, copied rather than
 * imported across the module boundary — exactly as `operations/rostering/generator-
 * support.ts` copies `writeContextFrom`/`scopedByLegalEntity` from `kernel/org/support.ts`
 * (CONVENTIONS §1: module boundaries go through a module's own `index.ts`, and there is no
 * shared `operations/attendance/support.ts` for this wave's three lanes to fight over).
 */

/** `punch_event` and `import_batch` are both scoped only by `legal_entity` (CONVENTIONS §3)
 *  — the same reasoning `generator-support.ts`'s `LEGAL_ENTITY_SCOPE` records: naming a
 *  dimension the row does not carry (`site`) would make every unrestricted staff context
 *  answer with no rows at all. */
export const LEGAL_ENTITY_SCOPE = { legal_entity: 'legal_entity_id' } as const

export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
  column = 'legal_entity_id',
): Q {
  return scoped(query, ctx, { legal_entity: column }) as Q
}

/**
 * Builds the `WriteContext` every repository write needs (`platform/db/repository.ts`) from
 * the request's `ScopeContext` (`SessionGuard`) plus the request/trace ids `bootstrap.ts`'s
 * request-context middleware stamps on every call.
 */
export function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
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

/**
 * `MultipartPart` declared structurally rather than as `Express.Multer.File`, for the same
 * reason `onboarding.http.ts` gives: multer ships inside `@nestjs/platform-express` and
 * `@types/multer` is not a dependency of this workspace, and reaching for it would make this
 * lane a second concurrent writer of `api/package.json`.
 */
export type MultipartPart = {
  buffer: Buffer
  mimetype: string
  originalname?: string
  size: number
}

/** The bytes half of the upload, as the `ObjectStore` port wants it. A missing part is a
 *  422, never a crash: the endpoint is multipart, and a client that posted JSON to it has
 *  made an ordinary mistake with an ordinary remedy. */
export function multipartPart(part: MultipartPart | undefined): UploadedFile {
  if (!part) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لم يصل ملف مع الطلب',
      messageEn: 'this endpoint is multipart and carried no file part named "file"',
      details: {
        fields: [
          {
            path: 'file',
            code: 'required',
            message_en: 'a multipart part named "file" is required',
            message_ar: 'الملف مطلوب',
          },
        ],
      },
    })
  }
  return {
    bytes: new Uint8Array(part.buffer.buffer, part.buffer.byteOffset, part.buffer.byteLength),
    contentType: part.mimetype,
    originalName: part.originalname ?? null,
  }
}

/** The repositories throw `… does not exist` for a row that is not there — translated to a
 *  404 the same way `kernel/identity/onboarding/onboarding.http.ts`'s `notFound` does. */
export function notFoundOn404(error: unknown): never {
  if (error instanceof DomainError) throw error
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}
