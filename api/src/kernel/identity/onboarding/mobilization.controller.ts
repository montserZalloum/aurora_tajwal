import { Body, Controller, Get, NotFoundException, Param, Post, Req } from '@nestjs/common'
import {
  commitMobilizationBatchSchema,
  createMobilizationBatchSchema,
  type CommitMobilizationBatchInput,
  type CreateMobilizationBatchInput,
  type MobilizationCommitResult,
  type MobilizationPreview,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createMobilizationService } from './index.js'

/**
 * E-8's three routes (spec §4): «كشف المباشرات» is previewed, re-read, and committed with
 * the hash of the preview the operator actually saw.
 *
 * There is deliberately no `PUT /mobilization/batches/{id}` and no way to edit a row after
 * the preview. A batch whose rows changed is a batch whose preview is a lie, and the fix
 * for a bad sheet is a new batch — which costs one paste and leaves the first one on the
 * record with its outcomes. CONVENTIONS §4: no bulk change without a preview, and the
 * preview has to be of the thing that will actually be applied.
 *
 * The service is resolved per REQUEST rather than at construction time, for the reason
 * `contract.controller.ts` gives: sibling factories in this module land concurrently and
 * an unfinished one resolved at bootstrap would take the whole router down.
 */

function notFound(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}

@Controller('mobilization')
export class MobilizationController {
  /**
   * `POST /mobilization/batches` — the rows in, the PREVIEW out. It creates nobody.
   *
   * `as_of` is the request's own business date (`ScopeContext.asOf`, Asia/Amman via
   * `platform/time.ts`) and is not a parameter: the 60-day backdate window is measured
   * from the day the operator is standing in, and a client that could name that day could
   * mobilize a crew into last quarter.
   */
  @RequirePermission('identity.mobilization.create')
  @Post('batches')
  async create(
    @Body(zodBody(createMobilizationBatchSchema)) body: CreateMobilizationBatchInput,
    @Req() request: HttpRequest,
  ): Promise<MobilizationPreview> {
    const ctx = requestScope(request)
    return createMobilizationService().create(body, ctx.principal.userAccountId, ctx.asOf)
  }

  /** `GET /mobilization/batches/{id}` — the stored preview and its hash, unchanged. */
  @RequirePermission('identity.mobilization.read')
  @Get('batches/:id')
  async get(@Param('id') batchId: string): Promise<MobilizationPreview> {
    try {
      return await createMobilizationService().get(batchId)
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * `POST /mobilization/batches/{id}/commit {preview_hash}` — applies exactly the previewed
   * outcomes, or refuses with 409 `PreviewStale` and applies nothing. The body carries the
   * hash and nothing else, because anything else in it would be a change nobody previewed.
   */
  @RequirePermission('identity.mobilization.commit')
  @Post('batches/:id/commit')
  async commit(
    @Param('id') batchId: string,
    @Body(zodBody(commitMobilizationBatchSchema)) body: CommitMobilizationBatchInput,
    @Req() request: HttpRequest,
  ): Promise<MobilizationCommitResult> {
    try {
      return await createMobilizationService().commit(
        batchId,
        body,
        requestScope(request).principal.userAccountId,
      )
    } catch (error) {
      notFound(error)
    }
  }
}
