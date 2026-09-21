import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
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
import type { HttpRequest } from '../../../platform/http/http-request.js'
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
      const { rows } = await appPool().query<{ person_id: string }>(
        'SELECT person_id FROM person_document WHERE id = $1',
        [documentId],
      )
      const personId = rows[0]?.person_id
      if (!personId) throw new Error(`person document ${documentId} does not exist`)
      await readScopedPersonRowOrThrow(appPool(), personId, ctx)
      return await documents().verify(documentId, ctx.principal.userAccountId)
    } catch (error) {
      notFound(error)
    }
  }
}
