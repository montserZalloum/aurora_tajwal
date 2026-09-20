import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import {
  mergeExecuteSchema,
  mergePreviewSchema,
  pageQuerySchema,
  type MergeCandidateRow,
  type MergeCandidateStatus,
  type MergeExecuteInput,
  type MergePreviewInput,
  type MergePreviewResult,
} from '@tajwal/contracts'
import { z } from 'zod'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { pageOf, stringParam, type ListResponse } from '../../../platform/http/pagination.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createMergeService, type MergeResult, type MergeScanReport } from '../index.js'

/**
 * E-5's routes (spec §4, `FR-EMP-5`).
 *
 * The service is resolved per REQUEST rather than at construction time, for
 * `person.controller.ts`'s reason: sibling factories in this module land concurrently and
 * an unfinished one resolved at bootstrap would take the whole router down.
 *
 * **Why the queue is at `/api/identity/merge-candidates` and not at
 * `/api/persons/merge-candidates`.** Nest registers routes in module order and Express
 * matches in registration order, so `GET /persons/:id` — declared by `PersonController` in
 * `IdentityModule`, which `app.module.ts` imports before `MergeModule` — would swallow
 * `GET /persons/merge-candidates` and answer 404 «person merge-candidates does not exist».
 * A route that exists and can never be reached is worse than one that was never written,
 * so the queue sits under `identity/`, beside `POST /identity/resolve` and the E-4 badge
 * queue that spec §4 already puts there. The four POSTs below keep their `persons/` paths
 * because none of them collides: `PersonController` declares no `@Post(':id')` and no
 * `@Post('merge…')`. Reported to the orchestrator — moving `MergeModule` ahead of
 * `IdentityModule` in `app.module.ts` is the one-line alternative.
 *
 * `POST …/merge-candidates/scan` is guarded by `identity.merge.preview` rather than
 * `identity.merge.read`: a scan WRITES candidate rows, and `identity.merge.read` is held by
 * the internal auditor, who «decides nothing» (`test/authz/matrix.ts`). There is no
 * `identity.merge.scan` in the closed permission list and inventing one would be a code
 * `permission-coverage.spec.ts` fails on.
 */

const dismissCandidateSchema = z.object({
  /** Free text, and mandatory: «لا نفس الشخص» is a decision somebody has to own. */
  reason: z.string().min(3).max(1000),
})
type DismissCandidateInput = z.infer<typeof dismissCandidateSchema>

function notFound(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}

@Controller('identity')
export class MergeCandidateController {
  /**
   * `GET /api/identity/merge-candidates?status=` — E-5's queue. `{ rows, total_row_count,
   * totals }` with the count over the whole filtered set within the caller's scope, never
   * the page (INV-9): a queue whose footer counts the page is how a duplicate waits behind
   * a «1–50 of 50».
   */
  @RequirePermission('identity.merge.read')
  @Get('merge-candidates')
  async list(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<MergeCandidateRow>> {
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    const status = stringParam(query, 'status') as MergeCandidateStatus | undefined
    const result = await createMergeService().candidates(
      { status, limit, offset },
      requestScope(request),
    )
    return { rows: [...result.rows], total_row_count: result.total_row_count, totals: {} }
  }
}

@Controller('persons')
export class MergeController {
  /**
   * `POST /api/persons/merge-candidates/scan` — rescores the population and upserts one
   * candidate per unordered pair. The report says what the scan DID (`scanned`, `created`,
   * `updated`), so an empty queue reads as «لا يوجد تطابق» rather than as a job that never
   * ran.
   */
  @RequirePermission('identity.merge.preview')
  @Post('merge-candidates/scan')
  async scan(@Req() request: HttpRequest): Promise<MergeScanReport> {
    return createMergeService().scan(requestScope(request))
  }

  /**
   * `POST /api/persons/merge/preview` — mandatory before an execute, and the reason E-5
   * exists. 200 and not Nest's 201: a preview creates nothing, and a 201 would say a merge
   * had left a row behind it.
   */
  @RequirePermission('identity.merge.preview')
  @HttpCode(200)
  @Post('merge/preview')
  async preview(
    @Body(zodBody(mergePreviewSchema)) body: MergePreviewInput,
    @Req() request: HttpRequest,
  ): Promise<MergePreviewResult> {
    try {
      return await createMergeService().preview(body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * `POST /api/persons/merge` — sensitive, audited, irreversible, one transaction. The body
   * carries the `preview_hash` the operator's own screen was drawn from; an execute without
   * one, or with one the server would no longer compute, is a 409 that moves nothing.
   */
  @RequirePermission('identity.merge.execute')
  @Post('merge')
  async execute(
    @Body(zodBody(mergeExecuteSchema)) body: MergeExecuteInput,
    @Req() request: HttpRequest,
  ): Promise<MergeResult> {
    try {
      return await createMergeService().execute(body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /** `POST /api/persons/merge-candidates/{id}/dismiss` — «ليسا نفس الشخص», with a reason. */
  @RequirePermission('identity.merge.dismiss')
  @Post('merge-candidates/:id/dismiss')
  async dismiss(
    @Param('id') candidateId: string,
    @Body(zodBody(dismissCandidateSchema)) body: DismissCandidateInput,
    @Req() request: HttpRequest,
  ): Promise<MergeCandidateRow> {
    try {
      return await createMergeService().dismiss(candidateId, body.reason, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }
}
