import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  coverageExceptionDraftSchema,
  createCoverageExceptionSchema,
  decideCoverageExceptionSchema,
  listCoverageExceptionsQuerySchema,
  proposeCoverageExceptionSchema,
  rejectCoverageExceptionSchema,
  revokeCoverageExceptionSchema,
  type CoverageExceptionDraft,
  type CoverageExceptionPreview,
  type CoverageExceptionRow,
  type CreateCoverageExceptionInput,
  type DecideCoverageExceptionInput,
  type ListCoverageExceptionsQuery,
  type ProposeCoverageExceptionInput,
  type RejectCoverageExceptionInput,
  type RevokeCoverageExceptionInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createCoverageExceptionService } from './index.js'

/**
 * The temporary roster coverage exception (0745) — R-12 «استثناء تغطية مؤقت».
 *
 *   POST /coverage-exceptions/propose       a balanced default from a cover date      (request)
 *   POST /coverage-exceptions/preview       before/after + balance for a full draft   (request)
 *   POST /coverage-exceptions               file the request (pending)                (request)
 *   POST /coverage-exceptions/:id/approve   apply it: roster, reclassify, reopen      (approve)
 *   POST /coverage-exceptions/:id/reject                                              (approve)
 *   POST /coverage-exceptions/:id/revoke    undo an approved one                      (approve)
 *   POST /coverage-exceptions/:id/cancel    the requester withdraws a pending one     (request)
 *   GET  /coverage-exceptions · /:id                                                  (read)
 *
 * No endpoint edits an exception: a different distribution is a new request.
 */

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

@Controller('coverage-exceptions')
export class CoverageExceptionController {
  @RequirePermission('rostering.coverage_exception.request')
  @Post('propose')
  async propose(
    @Body(zodBody(proposeCoverageExceptionSchema)) body: ProposeCoverageExceptionInput,
    @Req() req: HttpRequest,
  ): Promise<CoverageExceptionPreview> {
    return notFoundOn404(() => createCoverageExceptionService().propose(body, requestScope(req)))
  }

  @RequirePermission('rostering.coverage_exception.request')
  @Post('preview')
  async preview(
    @Body(zodBody(coverageExceptionDraftSchema)) body: CoverageExceptionDraft,
    @Req() req: HttpRequest,
  ): Promise<CoverageExceptionPreview> {
    return notFoundOn404(() => createCoverageExceptionService().preview(body, requestScope(req)))
  }

  @RequirePermission('rostering.coverage_exception.request')
  @Post()
  async create(
    @Body(zodBody(createCoverageExceptionSchema)) body: CreateCoverageExceptionInput,
    @Req() req: HttpRequest,
  ): Promise<CoverageExceptionRow> {
    return notFoundOn404(() =>
      createCoverageExceptionService().create(body, requestScope(req), writeContextFrom(req, body.reason)),
    )
  }

  @RequirePermission('rostering.coverage_exception.approve')
  @Post(':id/approve')
  async approve(
    @Param('id') id: string,
    @Body(zodBody(decideCoverageExceptionSchema)) body: DecideCoverageExceptionInput,
    @Req() req: HttpRequest,
  ): Promise<CoverageExceptionRow> {
    return notFoundOn404(() =>
      createCoverageExceptionService().approve(id, body.note, requestScope(req), writeContextFrom(req)),
    )
  }

  @RequirePermission('rostering.coverage_exception.approve')
  @Post(':id/reject')
  async reject(
    @Param('id') id: string,
    @Body(zodBody(rejectCoverageExceptionSchema)) body: RejectCoverageExceptionInput,
    @Req() req: HttpRequest,
  ): Promise<CoverageExceptionRow> {
    return notFoundOn404(() =>
      createCoverageExceptionService().reject(id, body.reason, requestScope(req), writeContextFrom(req, body.reason)),
    )
  }

  @RequirePermission('rostering.coverage_exception.approve')
  @Post(':id/revoke')
  async revoke(
    @Param('id') id: string,
    @Body(zodBody(revokeCoverageExceptionSchema)) body: RevokeCoverageExceptionInput,
    @Req() req: HttpRequest,
  ): Promise<CoverageExceptionRow> {
    return notFoundOn404(() =>
      createCoverageExceptionService().revoke(id, body.reason, requestScope(req), writeContextFrom(req, body.reason)),
    )
  }

  @RequirePermission('rostering.coverage_exception.request')
  @Post(':id/cancel')
  async cancel(@Param('id') id: string, @Req() req: HttpRequest): Promise<CoverageExceptionRow> {
    return notFoundOn404(() =>
      createCoverageExceptionService().cancel(id, requestScope(req), writeContextFrom(req)),
    )
  }

  @RequirePermission('rostering.coverage_exception.read')
  @Get()
  async list(
    @Query(zodBody(listCoverageExceptionsQuerySchema)) query: ListCoverageExceptionsQuery,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<CoverageExceptionRow>> {
    return createCoverageExceptionService().list(requestScope(req), query)
  }

  @RequirePermission('rostering.coverage_exception.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<CoverageExceptionRow> {
    return notFoundOn404(() => createCoverageExceptionService().get(id, requestScope(req)))
  }
}
