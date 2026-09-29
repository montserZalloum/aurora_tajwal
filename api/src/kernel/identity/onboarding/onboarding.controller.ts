import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  createOnboardingSchema,
  onboardingCandidatesQuerySchema,
  onboardingListQuerySchema,
  rejectOnboardingSchema,
  updateOnboardingSchema,
  uploadDocumentSchema,
  type CreateOnboardingInput,
  type OcrSuggestions,
  type OnboardingDraft,
  type OnboardingCandidate,
  type PersonDocument,
  type RejectOnboardingInput,
  type UpdateOnboardingInput,
  type UploadDocumentInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import type { ListResponse } from '../../../platform/http/pagination.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { createOnboardingService, createStubOcrAssist, type OnboardingApproval } from './index.js'
import { MAX_DOCUMENT_BYTES } from './document.service.js'
import { multipartPart, notFound, type MultipartPart } from './onboarding.http.js'
import { onboardingCandidates } from './candidates.js'

/**
 * `/api/onboarding` — E-7, field onboarding (spec §4, `FR-EMP-8`).
 *
 * Services are resolved PER REQUEST through the factories in `index.js` rather than held
 * on the controller, for `person.controller.ts`'s own reason: sibling lanes land sibling
 * factories in this same module concurrently, and resolving them at construction time
 * would let one unfinished factory take the whole router down at bootstrap.
 *
 * The actor is the session's account id. These service signatures take an ACTOR and not a
 * `ScopeContext` (`./index.ts` fixes them that way), so the §2.7 data-scope predicate is
 * NOT applied to the draft queue — a real gap, recorded in the P1-T10a handover rather
 * than papered over with a filter that only looks like scoping.
 */
function onboarding() {
  return createOnboardingService({
    objects: createLocalVolumeObjectStore(),
    ocr: createStubOcrAssist(),
  })
}

@Controller('onboarding')
export class OnboardingController {
  /** The field operator may inspect name evidence, not the HR merge queue or a verdict. */
  @RequirePermission('identity.onboarding.create')
  @Get('candidates')
  async candidates(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<OnboardingCandidate>> {
    const parsed = zodBody(onboardingCandidatesQuerySchema).transform(query, { type: 'query' })
    const result = await onboardingCandidates(parsed.name_ar, requestScope(request))
    return { ...result, totals: {} }
  }

  /** HR's review queue. `total_row_count` spans the whole filtered set (INV-9). */
  @RequirePermission('identity.onboarding.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<OnboardingDraft>> {
    const parsed = zodBody(onboardingListQuerySchema).transform(query, { type: 'query' })
    const result = await onboarding().list(parsed)
    return { rows: result.rows, total_row_count: result.total_row_count, totals: {} }
  }

  /**
   * Creates the draft AND `person(status = 'draft')` in one transaction. The person has
   * no master job number and, by the 0106 trigger, cannot hold a contract until HR
   * approves him.
   */
  @RequirePermission('identity.onboarding.create')
  @Post()
  async create(
    @Body(zodBody(createOnboardingSchema)) body: CreateOnboardingInput,
    @Req() request: HttpRequest,
  ): Promise<OnboardingDraft> {
    return onboarding().create(body, requestScope(request).principal.userAccountId)
  }

  @RequirePermission('identity.onboarding.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<OnboardingDraft> {
    try {
      return await onboarding().get(id)
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * The engineer's corrections after OCR — a subset, not a replacement. Guarded by
   * `identity.onboarding.create` because there is no `…update` code in the authorisation
   * matrix and correcting the draft you are capturing is the same act by the same roles;
   * flagged in the handover so the matrix can gain its own row if that reading is wrong.
   */
  @RequirePermission('identity.onboarding.create')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateOnboardingSchema)) body: UpdateOnboardingInput,
    @Req() request: HttpRequest,
  ): Promise<OnboardingDraft> {
    try {
      return await onboarding().update(id, body, requestScope(request).principal.userAccountId)
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * Multipart. The bytes go to the ObjectStore and `person_document` keeps only the key
   * (PD-2); the row hangs off the draft's PERSON, so the documents survive approval
   * without being moved. The 10 MB ceiling is enforced HERE by multer and AGAIN in
   * `assertUploadable` — the second is the one that covers every non-HTTP caller.
   */
  @RequirePermission('identity.document.upload')
  @Post(':id/documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES } }))
  async uploadDocument(
    @Param('id') id: string,
    @Body(zodBody(uploadDocumentSchema)) body: UploadDocumentInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
  ): Promise<PersonDocument> {
    try {
      return await onboarding().uploadDocument(
        id,
        body,
        multipartPart(file),
        requestScope(request).principal.userAccountId,
      )
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * Runs the stub over an uploaded document and stores the suggestions on the draft. It
   * FILLS A FORM: not one person column is written from it, and `accepted` stays false
   * until the engineer confirms the reading (INV-8).
   */
  @RequirePermission('identity.onboarding.create')
  @Post(':id/ocr')
  async ocr(
    @Param('id') id: string,
    @Body() body: { document_id?: string },
    @Req() request: HttpRequest,
  ): Promise<OcrSuggestions> {
    try {
      return await onboarding().ocr(
        id,
        body?.document_id ?? '',
        requestScope(request).principal.userAccountId,
      )
    } catch (error) {
      notFound(error)
    }
  }

  /** No body: the draft's own fields ARE the payload. */
  @RequirePermission('identity.onboarding.submit')
  @Post(':id/submit')
  async submit(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<OnboardingDraft> {
    try {
      return await onboarding().submit(id, requestScope(request).principal.userAccountId)
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * HR's act, and HR's alone (the matrix denies it to every other role, `super_admin`
   * included): it assigns the master job number, writes the matching
   * `internal_reference` chain and moves the man to `probation` — which is what turns
   * him into somebody who can hold a contract.
   */
  @RequirePermission('identity.onboarding.approve')
  @Post(':id/approve')
  async approve(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<OnboardingApproval> {
    try {
      return await onboarding().approve(id, requestScope(request).principal.userAccountId)
    } catch (error) {
      notFound(error)
    }
  }

  /** 422 `ReasonRequired` without one (PD-44): «مرفوض» sends the engineer nothing. */
  @RequirePermission('identity.onboarding.reject')
  @Post(':id/reject')
  async reject(
    @Param('id') id: string,
    @Body(zodBody(rejectOnboardingSchema)) body: RejectOnboardingInput,
    @Req() request: HttpRequest,
  ): Promise<OnboardingDraft> {
    try {
      return await onboarding().reject(id, body, requestScope(request).principal.userAccountId)
    } catch (error) {
      notFound(error)
    }
  }
}
