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
  Res,
  StreamableFile,
} from '@nestjs/common'
import {
  createPaymentFileSchema,
  createSettlementInputSchema,
  heldPaymentsQuerySchema,
  holdPaymentInstructionSchema,
  paymentsQuerySchema,
  putPaymentChannelDataSchema,
  recallPaymentFileSchema,
  voidPaymentFileSchema,
  type CreatePaymentFileInput,
  type CreatePaymentFileResponse,
  type CreateSettlementInput,
  type HeldPaymentsQuery,
  type HeldPaymentsResponse,
  type HoldPaymentInstructionInput,
  type PaymentFileResponse,
  type PaymentInstructionRow,
  type PaymentScopesResponse,
  type PaymentsQuery,
  type PaymentsResponse,
  type PutPaymentChannelDataInput,
  type RecallPaymentFileInput,
  type SettleSettlementResponse,
  type SettlementResponse,
  type VoidPaymentFileInput,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  createPaymentFileService,
  createPaymentInstructionService,
  createSettlementService,
  createSuspenseBalanceService,
} from './index.js'

/**
 * P5-T13 — the disbursement HTTP surface (spec §4, §2.16).
 *
 * Every route addresses an entity-scoped row by id and is therefore `scoped()`: a row in
 * another legal entity is the SAME does-not-exist a missing id is (never a 403). The write
 * routes carry `Idempotency-Key` through the platform interceptor like every mutating route.
 */
@Controller()
export class DisbursementController {
  @RequirePermission('payroll.settlement.assemble')
  @Post('settlements')
  async assemble(
    @Body(zodBody(createSettlementInputSchema)) body: CreateSettlementInput,
    @Req() request: HttpRequest,
  ): Promise<SettlementResponse> {
    return notFound(() => createSettlementService().assemble(body, writeContextFor(request)))
  }

  @RequirePermission('payroll.settlement.read')
  @Get('settlements/:settlementId')
  async get(
    @Param('settlementId') settlementId: string,
    @Req() request: HttpRequest,
  ): Promise<SettlementResponse> {
    return notFound(() => createSettlementService().get(requestScope(request), settlementId))
  }

  @RequirePermission('payroll.settlement.settle')
  @Post('settlements/:settlementId/settle')
  async settle(
    @Param('settlementId') settlementId: string,
    @Req() request: HttpRequest,
  ): Promise<SettleSettlementResponse> {
    return notFound(() =>
      createSettlementService().settle(settlementId, writeContextFor(request)),
    )
  }

  @RequirePermission('disbursement.file.generate')
  @Post('payments/files')
  async generate(
    @Body(zodBody(createPaymentFileSchema)) body: CreatePaymentFileInput,
    @Req() request: HttpRequest,
  ): Promise<CreatePaymentFileResponse> {
    return createPaymentFileService().generate(body, writeContextFor(request))
  }

  /**
   * `GET /payments/files/{fileId}/export` — the STORED BYTES of a generated file, served as
   * a download under the name the store recorded and `text/csv`.
   *
   * P-10's «تصدير (تنزيل)» needs the file itself: the route used to answer the storage key
   * and the hash as JSON, which the screen could only render as «مستند مرفوع» — the operator
   * could never inspect or hand off the CSV. The permission is unchanged
   * (`disbursement.file.generate`, the gate the export always carried); the digest is
   * verified on read inside the service, so a missing or altered object is a typed 409
   * rather than bytes that no longer match the hash the row attests to.
   */
  @RequirePermission('disbursement.file.generate')
  @Get('payments/files/:fileId/export')
  async export(
    @Param('fileId') fileId: string,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await notFound(() =>
      createPaymentFileService().download(fileId, requestScope(request)),
    )
    response.setHeader('X-Content-Type-Options', 'nosniff')
    return new StreamableFile(file.bytes, {
      type: file.contentType,
      disposition: contentDisposition(file.fileName),
      length: file.bytes.byteLength,
    })
  }

  @RequirePermission('disbursement.file.transmit')
  @Post('payments/files/:fileId/transmit')
  async transmit(
    @Param('fileId') fileId: string,
    @Req() request: HttpRequest,
  ): Promise<PaymentFileResponse> {
    return notFound(() => createPaymentFileService().transmit(fileId, writeContextFor(request)))
  }

  @RequirePermission('disbursement.file.recall')
  @Post('payments/files/:fileId/recall')
  async recall(
    @Param('fileId') fileId: string,
    @Body(zodBody(recallPaymentFileSchema)) body: RecallPaymentFileInput,
    @Req() request: HttpRequest,
  ): Promise<PaymentFileResponse> {
    return notFound(() => createPaymentFileService().recall(fileId, body, writeContextFor(request)))
  }

  /**
   * `POST /payments/files/{fileId}/void` (E2E-R02-011) — cancel a `generated` file before it
   * is transmitted, freeing its instructions so a corrected one can be filed again. The
   * reason is mandatory (`voidPaymentFileSchema`) and the act is audited. A transmitted file
   * is recalled, not voided; the service answers the typed 409. Same permission as
   * `generate` — voiding is the undo of a generation, not a wider authority.
   */
  @RequirePermission('disbursement.file.generate')
  @Post('payments/files/:fileId/void')
  async void(
    @Param('fileId') fileId: string,
    @Body(zodBody(voidPaymentFileSchema)) body: VoidPaymentFileInput,
    @Req() request: HttpRequest,
  ): Promise<PaymentFileResponse> {
    return notFound(() => createPaymentFileService().void(fileId, body, writeContextFor(request)))
  }

  @RequirePermission('disbursement.instruction.hold')
  @Post('payments/:instructionId/hold')
  async hold(
    @Param('instructionId') instructionId: string,
    @Body(zodBody(holdPaymentInstructionSchema)) body: HoldPaymentInstructionInput,
    @Req() request: HttpRequest,
  ): Promise<PaymentInstructionRow> {
    return notFound(() =>
      createPaymentInstructionService().hold(instructionId, body, writeContextFor(request)),
    )
  }

  @RequirePermission('disbursement.instruction.release')
  @Post('payments/:instructionId/release')
  async release(
    @Param('instructionId') instructionId: string,
    @Req() request: HttpRequest,
  ): Promise<PaymentInstructionRow> {
    return notFound(() =>
      createPaymentInstructionService().release(instructionId, writeContextFor(request)),
    )
  }

  @RequirePermission('disbursement.channel_data.write')
  @Put('payments/:instructionId/channel-data')
  async setChannelData(
    @Param('instructionId') instructionId: string,
    @Body(zodBody(putPaymentChannelDataSchema)) body: PutPaymentChannelDataInput,
    @Req() request: HttpRequest,
  ): Promise<PaymentInstructionRow> {
    return notFound(() =>
      createPaymentInstructionService().setChannelData(instructionId, body, writeContextFor(request)),
    )
  }

  /** The months with payment instructions; shares the instruction-read gate with P-10. */
  @RequirePermission('disbursement.instruction.read')
  @Get('payments/scopes')
  async scopes(@Req() request: HttpRequest): Promise<PaymentScopesResponse> {
    return createPaymentInstructionService().scopes(requestScope(request))
  }

  /**
   * P5-FIX-01 — `GET /payments?scope=&channel=&status=` (PD-94). Declared BEFORE
   * `GET /payments/held` so the class registers it first; the gate spec also requests
   * `/payments/held` to prove the literal route is not shadowed.
   */
  @RequirePermission('disbursement.instruction.read')
  @Get('payments')
  async list(
    @Query(zodBody(paymentsQuerySchema)) query: PaymentsQuery,
    @Req() request: HttpRequest,
  ): Promise<PaymentsResponse> {
    return createPaymentInstructionService().list(requestScope(request), query)
  }

  @RequirePermission('disbursement.instruction.read')
  @Get('payments/held')
  async held(
    @Query(zodBody(heldPaymentsQuerySchema)) query: HeldPaymentsQuery,
    @Req() request: HttpRequest,
  ): Promise<HeldPaymentsResponse> {
    return createSuspenseBalanceService().held(requestScope(request), query)
  }
}

/** A foreign-entity or missing id is a 404 in the envelope, never a 403. */
async function notFound<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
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

/**
 * `Content-Disposition`, spelled twice on purpose (RFC 6266 §4.1) — the same helper the
 * document and import-template downloads use. Most users will see the generated
 * `payment-file-<id>.csv` (ASCII), but the stored original name is honoured verbatim and
 * `filename*=` keeps any non-ASCII spelling a deployment configures from arriving mangled.
 */
function contentDisposition(fileName: string): string {
  const ascii = fileName.replaceAll(/[^\u0020-\u007e]/g, '').replaceAll(/["\\]/g, '').trim()
  return `attachment; filename="${ascii || 'payment-file.csv'}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}
