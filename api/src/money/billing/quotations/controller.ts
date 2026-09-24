import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  quotationAcceptRequestSchema,
  quotationCreateRequestSchema,
  quotationSupersedeRequestSchema,
  quotationTransitionRequestSchema,
  quotationUpdateRequestSchema,
  quotationsListQuerySchema,
  type QuotationAcceptPreviewResponse,
  type QuotationAcceptRequest,
  type QuotationCreateRequest,
  type QuotationResponse,
  type QuotationsListResponse,
  type QuotationSupersedeRequest,
  type QuotationTransitionRequest,
  type QuotationUpdateRequest,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { createQuotationService } from '../index.js'
import { notFoundOn404, writeContextFrom } from '../../../kernel/org/support.js'

type QuotationWriteContext = ReturnType<typeof writeContextFrom> & { legalEntityId: string }

function quotationWriteContext(req: HttpRequest, reason?: string): QuotationWriteContext {
  const scope = requestScope(req)
  return {
    ...writeContextFrom(req, reason),
    legalEntityId: scope.principal.legalEntityId,
  }
}

/** `/quotations*` — B-7's lifecycle and the preview-before-accept boundary. */
@Controller('quotations')
export class QuotationController {
  @RequirePermission('billing.quotation.view')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() req: HttpRequest,
  ): Promise<QuotationsListResponse> {
    const parsed = zodBody(quotationsListQuerySchema).transform(query, { type: 'query' })
    return createQuotationService().list(requestScope(req), parsed)
  }

  @RequirePermission('billing.quotation.manage')
  @Post()
  async create(
    @Body(zodBody(quotationCreateRequestSchema)) body: QuotationCreateRequest,
    @Req() req: HttpRequest,
  ): Promise<QuotationResponse> {
    return notFoundOn404(() => createQuotationService().create(body, quotationWriteContext(req)))
  }

  @RequirePermission('billing.quotation.view')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<QuotationResponse> {
    return createQuotationService().get(requestScope(req), id)
  }

  @RequirePermission('billing.quotation.manage')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(quotationUpdateRequestSchema)) body: QuotationUpdateRequest,
    @Req() req: HttpRequest,
  ): Promise<QuotationResponse> {
    return notFoundOn404(() => createQuotationService().update(id, body, quotationWriteContext(req)))
  }

  @RequirePermission('billing.quotation.manage')
  @Post(':id/send')
  async send(
    @Param('id') id: string,
    @Body(zodBody(quotationTransitionRequestSchema)) body: QuotationTransitionRequest,
    @Req() req: HttpRequest,
  ): Promise<QuotationResponse> {
    return notFoundOn404(() =>
      createQuotationService().send(id, body, quotationWriteContext(req, body.reason)),
    )
  }

  @RequirePermission('billing.quotation.manage')
  @Post(':id/reject')
  async reject(
    @Param('id') id: string,
    @Body(zodBody(quotationTransitionRequestSchema)) body: QuotationTransitionRequest,
    @Req() req: HttpRequest,
  ): Promise<QuotationResponse> {
    return notFoundOn404(() =>
      createQuotationService().reject(id, body, quotationWriteContext(req, body.reason)),
    )
  }

  @RequirePermission('billing.quotation.manage')
  @Post(':id/supersede')
  async supersede(
    @Param('id') id: string,
    @Body(zodBody(quotationSupersedeRequestSchema)) body: QuotationSupersedeRequest,
    @Req() req: HttpRequest,
  ): Promise<QuotationResponse> {
    return notFoundOn404(() =>
      createQuotationService().supersede(id, body, quotationWriteContext(req)),
    )
  }

  @RequirePermission('billing.quotation.accept')
  @Post(':id/accept/preview')
  async acceptPreview(
    @Param('id') id: string,
    @Req() req: HttpRequest,
  ): Promise<QuotationAcceptPreviewResponse> {
    return notFoundOn404(() => createQuotationService().acceptPreview(requestScope(req), id))
  }

  @RequirePermission('billing.quotation.accept')
  @Post(':id/accept')
  async accept(
    @Param('id') id: string,
    @Body(zodBody(quotationAcceptRequestSchema)) body: QuotationAcceptRequest,
    @Req() req: HttpRequest,
  ): Promise<QuotationResponse> {
    return notFoundOn404(() => createQuotationService().accept(id, body, quotationWriteContext(req)))
  }
}
