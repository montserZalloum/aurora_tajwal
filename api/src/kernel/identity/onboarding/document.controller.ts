import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  personDocumentsQuerySchema,
  uploadDocumentSchema,
  type PersonDocument,
  type UploadDocumentInput,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import type { HttpRequest, HttpResponse } from '../../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../../platform/http/pagination.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { readScopedPersonRowOrThrow } from '../person.repository.js'
import { MAX_DOCUMENT_BYTES } from './document.service.js'
import { createDocumentService } from './index.js'
import { multipartPart, notFound, type MultipartPart } from './onboarding.http.js'

/**
 * `/api/persons/{id}/documents` and `/api/documents/{id}/verify` (spec §4).
 *
 * `DocumentService` takes an ACTOR and not a `ScopeContext`, so §2.7's data-scope
 * predicate is applied HERE, by reading the person through the same scoped reader
 * `GET /persons/{id}` uses. A man outside the caller's scope is no row at all, which is
 * what lets this answer a 404 rather than confirm that somebody else's employee exists —
 * and a scoped person list in front of an unscoped document list would be the same leak
 * with one more click before it.
 */
function documents() {
  return createDocumentService({ objects: createLocalVolumeObjectStore() })
}

@Controller('persons')
export class PersonDocumentController {
  /** Audited as a read of the PERSON (§7.3): what a man's file contains is about him. */
  @RequirePermission('identity.document.read')
  @Get(':id/documents')
  async list(
    @Param('id') personId: string,
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<PersonDocument>> {
    const ctx = requestScope(request)
    try {
      await readScopedPersonRowOrThrow(appPool(), personId, ctx)
      const parsed = zodBody(personDocumentsQuerySchema).transform(query, { type: 'query' })
      return documents().listPage(personId, ctx.principal.userAccountId, pageOf(parsed))
    } catch (error) {
      notFound(error)
    }
  }

  /** Multipart, the same ObjectStore path E-7 uses. Image or PDF, at most 10 MB (§7). */
  @RequirePermission('identity.document.upload')
  @Post(':id/documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES } }))
  async upload(
    @Param('id') personId: string,
    @Body(zodBody(uploadDocumentSchema)) body: UploadDocumentInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
  ): Promise<PersonDocument> {
    const ctx = requestScope(request)
    try {
      await readScopedPersonRowOrThrow(appPool(), personId, ctx)
      return await documents().upload(
        personId,
        body,
        multipartPart(file),
        ctx.principal.userAccountId,
      )
    } catch (error) {
      notFound(error)
    }
  }
}

@Controller('documents')
export class DocumentController {
  /**
   * A human confirms the scan is what it claims to be. Scoped through the document's own
   * person, so verifying is refused for exactly the rows reading is.
   */
  @RequirePermission('identity.document.verify')
  @Post(':id/verify')
  async verify(
    @Param('id') documentId: string,
    @Req() request: HttpRequest,
  ): Promise<PersonDocument> {
    const ctx = requestScope(request)
    try {
      const service = documents()
      await readScopedPersonRowOrThrow(appPool(), await service.owner(documentId), ctx)
      return await service.verify(documentId, ctx.principal.userAccountId)
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * `GET /documents/{id}/content` — the bytes behind a row, which until now nothing
   * served. `person_document` has always carried `object_key` and the E-2 file has always
   * listed the rows, so the screen could say a passport scan was on file and could not
   * show it to anybody; the ObjectStore's `get()` existed with no route in front of it.
   *
   * Authorised by `identity.document.read` — the SAME code the list requires, because
   * this is the same fact with the bytes attached, and a download that a wider set of
   * roles could reach than the list would be the list's authorisation decided twice.
   * Scoped identically too: through the document's own person, so the bytes are refused
   * for exactly the rows the list is, and a man outside the caller's scope is a 404 and
   * not a confirmation that somebody else's employee exists.
   *
   * `attachment`, always, and `nosniff` beside it. `assertUploadable` admits any
   * `image/*`, which includes `image/svg+xml` — an SVG rendered INLINE from this origin
   * is script running with the operator's session, uploaded by whoever could reach the
   * upload endpoint. A file that is downloaded rather than rendered is a file that cannot
   * do that, and no screen in this application needs it any other way.
   */
  @RequirePermission('identity.document.read')
  @Get(':id/content')
  async content(
    @Param('id') documentId: string,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    const ctx = requestScope(request)
    try {
      const service = documents()
      await readScopedPersonRowOrThrow(appPool(), await service.owner(documentId), ctx)
      const file = await service.content(documentId, ctx.principal.userAccountId)
      response.setHeader('X-Content-Type-Options', 'nosniff')
      return new StreamableFile(file.bytes, {
        type: file.contentType,
        disposition: contentDisposition(file.fileName),
        length: file.bytes.byteLength,
      })
    } catch (error) {
      notFound(error)
    }
  }
}

/**
 * `Content-Disposition`, spelled twice on purpose (RFC 6266 §4.1). Most of this
 * application's documents are named in Arabic, and `filename=` is a token or a quoted
 * ASCII string — «جواز السفر.pdf» has no legal spelling there at all. `filename*=` is the
 * UTF-8 one every browser since IE9 prefers; the quoted ASCII form stays as the fallback
 * for whatever does not, and falls back again to the document id rather than to an empty
 * quoted string, which some clients save as the literal file name.
 */
function contentDisposition(fileName: string): string {
  const ascii = fileName.replaceAll(/[^\u0020-\u007e]/g, '').replaceAll(/["\\]/g, '').trim()
  return `attachment; filename="${ascii || 'document'}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}
