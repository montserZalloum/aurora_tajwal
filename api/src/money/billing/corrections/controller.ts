import { Body, Controller, Get, Param, Post, Query, Req, NotFoundException } from '@nestjs/common'
import {
  billingCorrectionChooseRequestSchema,
  billingCorrectionsListQuerySchema,
  creditNoteCreateRequestSchema,
  creditNoteTransitionRequestSchema,
  creditNotesListQuerySchema,
  type BillingCorrectionChooseRequest,
  type BillingCorrectionsListQuery,
  type CreditNoteCreateRequest,
  type CreditNoteTransitionRequest,
  type CreditNotesListQuery,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { appPool } from '../../../platform/db/pool.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { invoiceScopeColumns } from '../invoices/service.js'
import { createCorrectionService, createCreditNoteService } from '../corrections.factories.js'
import type { CorrectionWriteContext } from './support.js'

@Controller()
export class BillingCorrectionsController {
  @RequirePermission('billing.correction.read')
  @Get('billing/corrections')
  async listCorrections(
    @Query(zodBody(billingCorrectionsListQuerySchema)) query: BillingCorrectionsListQuery,
    @Req() request: HttpRequest,
  ) {
    return createCorrectionService().list(requestScope(request), query)
  }

  @RequirePermission('billing.correction.choose')
  @Post('billing/corrections/:id/choose')
  async chooseCorrection(
    @Param('id') id: string,
    @Body(zodBody(billingCorrectionChooseRequestSchema)) body: BillingCorrectionChooseRequest,
    @Req() request: HttpRequest,
  ) {
    return createCorrectionService().choose(id, body, writeContextFor(request))
  }

  @RequirePermission('billing.credit_note.manage')
  @Post('invoices/:invoiceId/credit-notes')
  async createCreditNote(
    @Param('invoiceId') invoiceId: string,
    @Body(zodBody(creditNoteCreateRequestSchema)) body: CreditNoteCreateRequest,
    @Req() request: HttpRequest,
  ) {
    await assertInvoiceInScope(invoiceId, requestScope(request))
    return createCreditNoteService().create(invoiceId, body, writeContextFor(request))
  }

  @RequirePermission('billing.credit_note.approve')
  @Post('credit-notes/:id/approve')
  async approveCreditNote(
    @Param('id') id: string,
    @Body(zodBody(creditNoteTransitionRequestSchema)) body: CreditNoteTransitionRequest,
    @Req() request: HttpRequest,
  ) {
    return createCreditNoteService().approve(id, body, writeContextFor(request))
  }

  @RequirePermission('billing.credit_note.approve')
  @Post('credit-notes/:id/issue')
  async issueCreditNote(
    @Param('id') id: string,
    @Body(zodBody(creditNoteTransitionRequestSchema)) body: CreditNoteTransitionRequest,
    @Req() request: HttpRequest,
  ) {
    return createCreditNoteService().issue(id, body, writeContextFor(request))
  }

  @RequirePermission('billing.credit_note.manage')
  @Post('credit-notes/:id/void')
  async voidCreditNote(
    @Param('id') id: string,
    @Body(zodBody(creditNoteTransitionRequestSchema)) body: CreditNoteTransitionRequest,
    @Req() request: HttpRequest,
  ) {
    return createCreditNoteService().void(id, body, writeContextFor(request))
  }

  @RequirePermission('billing.credit_note.manage')
  @Get('credit-notes')
  async listCreditNotes(
    @Query(zodBody(creditNotesListQuerySchema)) query: CreditNotesListQuery,
    @Req() request: HttpRequest,
  ) {
    return createCreditNoteService().list(requestScope(request), query)
  }
}

async function assertInvoiceInScope(
  invoiceId: string,
  ctx: ScopeContext,
): Promise<void> {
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

function writeContextFor(request: HttpRequest): CorrectionWriteContext {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    permissions: scope.principal.permissions,
    scopeContext: scope,
  }
}
