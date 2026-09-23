import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common'
import {
  DomainError,
  invoiceTemplateWriteSchema,
  invoiceTemplatesListQuerySchema,
  type InvoiceTemplateResponse,
  type InvoiceTemplateWrite,
  type InvoiceTemplatesListQuery,
  type InvoiceTemplatesListResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createInvoiceTemplateService } from '../invoices.factories.js'

/** The template catalog is configuration: all three routes use its one manage code. */
@Controller()
export class InvoiceTemplateController {
  @RequirePermission('billing.invoice_template.manage')
  @Get('invoice-templates')
  async list(
    @Query(zodBody(invoiceTemplatesListQuerySchema)) query: InvoiceTemplatesListQuery,
    @Req() request: HttpRequest,
  ): Promise<InvoiceTemplatesListResponse> {
    return createInvoiceTemplateService().list(requestScope(request), query)
  }

  @RequirePermission('billing.invoice_template.manage')
  @Post('invoice-templates')
  async create(
    @Body(zodBody(invoiceTemplateWriteSchema)) body: InvoiceTemplateWrite,
    @Req() request: HttpRequest,
  ): Promise<InvoiceTemplateResponse> {
    return notFound(() => createInvoiceTemplateService().create(body, writeContextFor(request)))
  }

  @RequirePermission('billing.invoice_template.manage')
  @Put('invoice-templates/:id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(invoiceTemplateWriteSchema)) body: InvoiceTemplateWrite,
    @Req() request: HttpRequest,
  ): Promise<InvoiceTemplateResponse> {
    return notFound(() => createInvoiceTemplateService().update(id, body, writeContextFor(request)))
  }
}

async function notFound<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (
      !(error instanceof DomainError) &&
      error instanceof Error &&
      error.message.includes('does not exist')
    ) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function writeContextFor(request: HttpRequest): WriteContext & { legalEntityId: string } {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}
