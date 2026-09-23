import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import {
  invoiceCancelRequestSchema,
  invoiceIssueRequestSchema,
  invoicePreviewRequestSchema,
  invoiceSupersedeDecisionRequestSchema,
  invoiceSupersedeRequestSchema,
  invoicesListQuerySchema,
  type InvoiceCancelRequest,
  type InvoiceIssueRequest,
  type InvoicePreviewRequest,
  type InvoiceSupersedeDecisionRequest,
  type InvoiceSupersedeRequest,
  type InvoicesListQuery,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createInvoiceService } from '../invoices.factories.js'

@Controller('invoices')
export class InvoiceController {
  @RequirePermission('billing.invoice.manage')
  @Post('preview')
  async preview(
    @Body(zodBody(invoicePreviewRequestSchema)) body: InvoicePreviewRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().preview(body, requestScope(request)))
  }

  @RequirePermission('billing.invoice.manage')
  @Post()
  async create(
    @Body(zodBody(invoicePreviewRequestSchema)) body: InvoicePreviewRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().createDraft(body, writeContextFor(request)))
  }

  @RequirePermission('billing.invoice.manage')
  @Get()
  async list(
    @Query(zodBody(invoicesListQuerySchema)) query: InvoicesListQuery,
    @Req() request: HttpRequest,
  ) {
    return createInvoiceService().list(requestScope(request), query)
  }

  @RequirePermission('billing.invoice.manage')
  @Get(':invoiceId/preview.html')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async previewHtml(
    @Param('invoiceId') invoiceId: string,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().previewHtml(requestScope(request), invoiceId))
  }

  @RequirePermission('billing.invoice.manage')
  @Get(':invoiceId')
  async get(
    @Param('invoiceId') invoiceId: string,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().get(requestScope(request), invoiceId))
  }

  @RequirePermission('billing.invoice.manage')
  @Post(':invoiceId/regenerate')
  async regenerate(
    @Param('invoiceId') invoiceId: string,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().regenerate(invoiceId, writeContextFor(request)))
  }

  @RequirePermission('billing.invoice.issue')
  @Post(':invoiceId/issue')
  async issue(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceIssueRequestSchema)) body: InvoiceIssueRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().issue(invoiceId, body, writeContextFor(request)))
  }

  @RequirePermission('billing.invoice.manage')
  @Post(':invoiceId/cancel')
  async cancel(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceCancelRequestSchema)) body: InvoiceCancelRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().cancel(invoiceId, body, writeContextFor(request)))
  }

  @RequirePermission('billing.invoice.supersede')
  @Post(':invoiceId/supersede')
  async supersede(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceSupersedeRequestSchema)) body: InvoiceSupersedeRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() => createInvoiceService().supersede(invoiceId, body, writeContextFor(request)))
  }

  @RequirePermission('billing.invoice.supersede')
  @Post(':invoiceId/supersede/approve')
  async approveSupersede(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceSupersedeDecisionRequestSchema)) body: InvoiceSupersedeDecisionRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() =>
      createInvoiceService().approveSupersede(invoiceId, body, writeContextFor(request)),
    )
  }

  @RequirePermission('billing.invoice.supersede')
  @Post(':invoiceId/supersede/reject')
  async rejectSupersede(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceSupersedeDecisionRequestSchema)) body: InvoiceSupersedeDecisionRequest,
    @Req() request: HttpRequest,
  ) {
    return notFound(() =>
      createInvoiceService().rejectSupersede(invoiceId, body, writeContextFor(request)),
    )
  }
}

async function notFound<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function writeContextFor(request: HttpRequest): WriteContext & {
  legalEntityId: string
  permissions: readonly string[]
} {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    permissions: scope.principal.permissions,
  }
}
