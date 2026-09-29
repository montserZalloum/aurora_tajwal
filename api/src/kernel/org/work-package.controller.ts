import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createWorkPackageSchema,
  updateWorkPackageSchema,
  workPackageListQuerySchema,
  type CreateWorkPackageInput,
  type UpdateWorkPackageInput,
  type WorkPackageRow,
  type WorkPackageListTotals,
  type WorkPackageStatus,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createWorkPackageService } from './index.js'
import { notFoundOn404, writeContextFrom } from './support.js'

/** `GET /work-packages?client=&contract=&status=&q=&page=&limit=` · `POST` · `PUT` (spec §4, FR-BIL-9). */
@Controller('work-packages')
export class WorkPackageController {
  @RequirePermission('org.work_package.read')
  @Get()
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<WorkPackageRow, WorkPackageListTotals>> {
    const parsed = zodBody(workPackageListQuerySchema).transform(query, { type: 'query' })
    return await createWorkPackageService().list({
      clientId: parsed.client,
      commercialContractId: parsed.contract,
      status: parsed.status as WorkPackageStatus | undefined,
      q: parsed.q,
    }, pageOf(parsed), requestScope(req))
  }

  @RequirePermission('org.work_package.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<WorkPackageRow> {
    return await notFoundOn404(() => createWorkPackageService().get(id, requestScope(req)))
  }

  @RequirePermission('org.work_package.create')
  @Post()
  async create(
    @Body(zodBody(createWorkPackageSchema)) body: CreateWorkPackageInput,
    @Req() req: HttpRequest,
  ): Promise<WorkPackageRow> {
    return await notFoundOn404(() => createWorkPackageService().create(body, writeContextFrom(req)))
  }

  @RequirePermission('org.work_package.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateWorkPackageSchema)) body: UpdateWorkPackageInput,
    @Req() req: HttpRequest,
  ): Promise<WorkPackageRow> {
    return await notFoundOn404(() => createWorkPackageService().update(id, body, writeContextFrom(req)))
  }
}
