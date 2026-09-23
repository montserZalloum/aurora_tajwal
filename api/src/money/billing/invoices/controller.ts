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
import { appPool } from '../../../platform/db/pool.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { createInvoiceService } from '../invoices.factories.js'
import { contractScopeColumns, invoiceScopeColumns } from './service.js'

@Controller('invoices')
export class InvoiceController {
  @RequirePermission('billing.invoice.manage')
  @Post('preview')
  async preview(
    @Body(zodBody(invoicePreviewRequestSchema)) body: InvoicePreviewRequest,
    @Req() request: HttpRequest,
  ) {
    const scope = requestScope(request)
    await assertContractInScope(body, scope)
    return createInvoiceService().preview(body, scope)
  }

  @RequirePermission('billing.invoice.manage')
  @Post()
  async create(
    @Body(zodBody(invoicePreviewRequestSchema)) body: InvoicePreviewRequest,
    @Req() request: HttpRequest,
  ) {
    await assertContractInScope(body, requestScope(request))
    return createInvoiceService().createDraft(body, writeContextFor(request))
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
    const scope = requestScope(request)
    await assertInvoiceInScope(invoiceId, scope)
    return createInvoiceService().previewHtml(scope, invoiceId)
  }

  @RequirePermission('billing.invoice.manage')
  @Get(':invoiceId')
  async get(
    @Param('invoiceId') invoiceId: string,
    @Req() request: HttpRequest,
  ) {
    const scope = requestScope(request)
    await assertInvoiceInScope(invoiceId, scope)
    return createInvoiceService().get(scope, invoiceId)
  }

  @RequirePermission('billing.invoice.manage')
  @Post(':invoiceId/regenerate')
  async regenerate(
    @Param('invoiceId') invoiceId: string,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createInvoiceService().regenerate(invoiceId, writeContextFor(request))
  }

  @RequirePermission('billing.invoice.issue')
  @Post(':invoiceId/issue')
  async issue(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceIssueRequestSchema)) body: InvoiceIssueRequest,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createInvoiceService().issue(invoiceId, body, writeContextFor(request))
  }

  @RequirePermission('billing.invoice.manage')
  @Post(':invoiceId/cancel')
  async cancel(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceCancelRequestSchema)) body: InvoiceCancelRequest,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createInvoiceService().cancel(invoiceId, body, writeContextFor(request))
  }

  @RequirePermission('billing.invoice.supersede')
  @Post(':invoiceId/supersede')
  async supersede(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceSupersedeRequestSchema)) body: InvoiceSupersedeRequest,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createInvoiceService().supersede(invoiceId, body, writeContextFor(request))
  }

  @RequirePermission('billing.invoice.supersede')
  @Post(':invoiceId/supersede/approve')
  async approveSupersede(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceSupersedeDecisionRequestSchema)) body: InvoiceSupersedeDecisionRequest,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createInvoiceService().approveSupersede(invoiceId, body, writeContextFor(request))
  }

  @RequirePermission('billing.invoice.supersede')
  @Post(':invoiceId/supersede/reject')
  async rejectSupersede(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(invoiceSupersedeDecisionRequestSchema)) body: InvoiceSupersedeDecisionRequest,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createInvoiceService().rejectSupersede(invoiceId, body, writeContextFor(request))
  }
}

async function assertInvoiceInScope(invoiceId: string, ctx: ScopeContext): Promise<void> {
  const query = scoped(
    {
      text: 'SELECT i.id FROM invoice i WHERE i.id = $1',
      values: [invoiceId],
    },
    ctx,
    invoiceScopeColumns(ctx),
  )
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw new NotFoundException('invoice is not in the caller scope')
}

async function assertContractInScope(
  input: InvoicePreviewRequest,
  ctx: ScopeContext,
): Promise<void> {
  const query = scoped(
    {
      text:
        'SELECT cc.id FROM commercial_contract cc ' +
        'LEFT JOIN work_package wp ON wp.id = $2::text ' +
        'WHERE cc.id = $1 ' +
        'AND cc.valid_from < ($3::date + INTERVAL \'1 month\') ' +
        'AND (cc.valid_to IS NULL OR cc.valid_to > $3::date) ' +
        'AND ($2::text IS NULL OR wp.commercial_contract_id = cc.id)',
      values: [input.commercial_contract_id, input.work_package_id ?? null, input.period + '-01'],
    },
    ctx,
    contractScopeColumns(ctx, 'cc', 'wp.id'),
  )
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw new NotFoundException('commercial contract is not in the caller scope')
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
