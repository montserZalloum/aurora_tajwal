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
  nonLaborItemRetireRequestSchema,
  nonLaborItemWriteSchema,
  nonLaborItemsListQuerySchema,
  nonLaborUsageCreateRequestSchema,
  nonLaborUsageListQuerySchema,
  nonLaborUsageVoidRequestSchema,
  type NonLaborItemResponse,
  type NonLaborItemRetireRequest,
  type NonLaborItemWrite,
  type NonLaborItemsListQuery,
  type NonLaborItemsListResponse,
  type NonLaborUsageCreateRequest,
  type NonLaborUsageListQuery,
  type NonLaborUsageListResponse,
  type NonLaborUsageResponse,
  type NonLaborUsageVoidRequest,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createNonLaborService } from '../invoices.factories.js'

@Controller()
export class NonLaborController {
  @RequirePermission('billing.non_labor_item.manage')
  @Get('non-labor-items')
  async listItems(
    @Query(zodBody(nonLaborItemsListQuerySchema)) query: NonLaborItemsListQuery,
    @Req() request: HttpRequest,
  ): Promise<NonLaborItemsListResponse> {
    return createNonLaborService().listItems(requestScope(request), query)
  }

  @RequirePermission('billing.non_labor_item.manage')
  @Post('non-labor-items')
  async createItem(
    @Body(zodBody(nonLaborItemWriteSchema)) body: NonLaborItemWrite,
    @Req() request: HttpRequest,
  ): Promise<NonLaborItemResponse> {
    return notFound(() => createNonLaborService().createItem(body, writeContextFor(request)))
  }

  @RequirePermission('billing.non_labor_item.manage')
  @Put('non-labor-items/:id')
  async updateItem(
    @Param('id') id: string,
    @Body(zodBody(nonLaborItemWriteSchema)) body: NonLaborItemWrite,
    @Req() request: HttpRequest,
  ): Promise<NonLaborItemResponse> {
    return notFound(() => createNonLaborService().updateItem(id, body, writeContextFor(request)))
  }

  @RequirePermission('billing.non_labor_item.manage')
  @Post('non-labor-items/:id/retire')
  async retireItem(
    @Param('id') id: string,
    @Body(zodBody(nonLaborItemRetireRequestSchema)) body: NonLaborItemRetireRequest,
    @Req() request: HttpRequest,
  ): Promise<NonLaborItemResponse> {
    return notFound(() => createNonLaborService().retireItem(id, body, writeContextFor(request)))
  }

  @RequirePermission('billing.non_labor_item.manage')
  @Post('non-labor-usage')
  async recordUsage(
    @Body(zodBody(nonLaborUsageCreateRequestSchema)) body: NonLaborUsageCreateRequest,
    @Req() request: HttpRequest,
  ): Promise<NonLaborUsageResponse> {
    return notFound(() => createNonLaborService().recordUsage(body, writeContextFor(request)))
  }

  @RequirePermission('billing.non_labor_item.manage')
  @Get('non-labor-usage')
  async listUsage(
    @Query(zodBody(nonLaborUsageListQuerySchema)) query: NonLaborUsageListQuery,
    @Req() request: HttpRequest,
  ): Promise<NonLaborUsageListResponse> {
    return createNonLaborService().listUsage(requestScope(request), query)
  }

  @RequirePermission('billing.non_labor_item.manage')
  @Post('non-labor-usage/:id/void')
  async voidUsage(
    @Param('id') id: string,
    @Body(zodBody(nonLaborUsageVoidRequestSchema)) body: NonLaborUsageVoidRequest,
    @Req() request: HttpRequest,
  ): Promise<NonLaborUsageResponse> {
    return notFound(() => createNonLaborService().voidUsage(id, body, writeContextFor(request)))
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
