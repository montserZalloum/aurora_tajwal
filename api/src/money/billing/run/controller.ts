import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common'
import {
  billingLineSetBillableRequestSchema,
  billingLineSetTitleOverrideRequestSchema,
  billingLinesListQuerySchema,
  billingRunCreateRequestSchema,
  billingSheetListQuerySchema,
  billingSheetSourceQuerySchema,
  type BillingLineSetBillableRequest,
  type BillingLineSetTitleOverrideRequest,
  type BillingLinesListQuery,
  type BillingRunCreateRequest,
  type BillingSheetListQuery,
  type BillingSheetSourceQuery,
} from '@tajwal/contracts'

import type { WriteContext } from '../../../platform/db/repository.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createBillingLineService, createBillingRunService } from '../run.factories.js'
import { readBillingSheet } from './billing-sheet.js'
import { readBillingSheetSource } from './sheet-source.js'

function writeContextFor(request: HttpRequest): WriteContext & { legalEntityId: string; permissions: readonly string[] } {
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

@Controller()
export class BillingRunController {
  @RequirePermission('billing.run.start')
  @Post('billing/runs')
  start(
    @Body(zodBody(billingRunCreateRequestSchema)) body: BillingRunCreateRequest,
    @Req() request: HttpRequest,
  ) {
    return createBillingRunService().start(body, writeContextFor(request))
  }

  @RequirePermission('billing.billing_line.read')
  @Get('billing/runs/:runId')
  getRun(@Param('runId') runId: string, @Req() request: HttpRequest) {
    return createBillingRunService().get(requestScope(request), runId)
  }

  @RequirePermission('billing.billing_sheet.read')
  @Get('billing/sheet')
  getSheet(
    @Query(zodBody(billingSheetListQuerySchema)) query: BillingSheetListQuery,
    @Req() request: HttpRequest,
  ) {
    return readBillingSheet(requestScope(request), query)
  }

  @RequirePermission('billing.billing_sheet.read')
  @Get('billing/sheet/source')
  getSheetSource(
    @Query(zodBody(billingSheetSourceQuerySchema)) query: BillingSheetSourceQuery,
    @Req() request: HttpRequest,
  ) {
    return readBillingSheetSource(requestScope(request), query)
  }

  @RequirePermission('billing.billing_line.read')
  @Get('billing/lines')
  listLines(
    @Query(zodBody(billingLinesListQuerySchema)) query: BillingLinesListQuery,
    @Req() request: HttpRequest,
  ) {
    return createBillingLineService().list(requestScope(request), query)
  }

  @RequirePermission('billing.billing_line.read')
  @Get('billing/lines/:lineId')
  getLine(@Param('lineId') lineId: string, @Req() request: HttpRequest) {
    return createBillingLineService().get(requestScope(request), lineId)
  }

  @RequirePermission('billing.billing_line.set_billable')
  @Put('billing/lines/:lineId/billable')
  setBillable(
    @Param('lineId') lineId: string,
    @Body(zodBody(billingLineSetBillableRequestSchema)) body: BillingLineSetBillableRequest,
    @Req() request: HttpRequest,
  ) {
    return createBillingLineService().setBillable(lineId, body, writeContextFor(request))
  }

  @RequirePermission('billing.billing_line.override_title')
  @Put('billing/lines/:lineId/title-override')
  setTitleOverride(
    @Param('lineId') lineId: string,
    @Body(zodBody(billingLineSetTitleOverrideRequestSchema)) body: BillingLineSetTitleOverrideRequest,
    @Req() request: HttpRequest,
  ) {
    return createBillingLineService().setTitleOverride(lineId, body, writeContextFor(request))
  }
}
