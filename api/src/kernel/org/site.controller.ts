import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createSiteSchema,
  updateSiteSchema,
  type CreateSiteInput,
  type DepartmentRow,
  type SiteRow,
  type UpdateSiteInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDepartmentService, createSiteService } from './index.js'
import { boolParam, notFoundOn404, writeContextFrom } from './support.js'

/**
 * `GET /sites?client=` · `POST /sites` · `PUT /sites/{id}` ·
 * `GET /sites/{id}/departments?as_of=` (spec §4).
 *
 * `SiteService.archive` has no route here on purpose: `site.archived_at` exists in
 * 0101 and §4 lists no path that writes it in this phase (`kernel/org/index.ts`'s own
 * note on `SiteService.archive`) — the service method stays ready for the day a screen
 * asks for it, without a permission code nobody has decided sitting in the matrix today.
 */
@Controller('sites')
export class SiteController {
  @RequirePermission('org.site.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<SiteRow>> {
    const rows = await createSiteService().list({
      clientId: query['client'],
      includeArchived: boolParam(query, 'include_archived'),
    })
    return { rows, total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('org.site.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<SiteRow> {
    return await notFoundOn404(() => createSiteService().get(id))
  }

  @RequirePermission('org.department.read')
  @Get(':id/departments')
  async departments(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<DepartmentRow>> {
    const rows = await createDepartmentService().list({
      siteId: id,
      asOf: query['as_of'],
      includeClosed: boolParam(query, 'include_closed'),
    })
    return { rows, total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('org.site.create')
  @Post()
  async create(
    @Body(zodBody(createSiteSchema)) body: CreateSiteInput,
    @Req() req: HttpRequest,
  ): Promise<SiteRow> {
    return await createSiteService().create(body, writeContextFrom(req))
  }

  @RequirePermission('org.site.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateSiteSchema)) body: UpdateSiteInput,
    @Req() req: HttpRequest,
  ): Promise<SiteRow> {
    return await notFoundOn404(() => createSiteService().update(id, body, writeContextFrom(req)))
  }
}
