import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createSiteSchema,
  departmentListQuerySchema,
  siteListQuerySchema,
  updateSiteSchema,
  type CreateSiteInput,
  type DepartmentRow,
  type SiteRow,
  type UpdateSiteInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDepartmentService, createSiteService } from './index.js'
import { notFoundOn404, writeContextFrom } from './support.js'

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
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<SiteRow>> {
    const parsed = zodBody(siteListQuerySchema).transform(query, { type: 'query' })
    return createSiteService().listPage(
      { clientId: parsed.client, includeArchived: parsed.include_archived === 'true' },
      pageOf(parsed),
      requestScope(req),
    )
  }

  @RequirePermission('org.site.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<SiteRow> {
    return await notFoundOn404(() => createSiteService().get(id, requestScope(req)))
  }

  @RequirePermission('org.department.read')
  @Get(':id/departments')
  async departments(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<DepartmentRow>> {
    const parsed = zodBody(departmentListQuerySchema).transform(query, { type: 'query' })
    return createDepartmentService().listPage(
      {
        siteId: id,
        asOf: parsed.as_of,
        includeClosed: parsed.include_closed === 'true',
      },
      pageOf(parsed),
      requestScope(req),
    )
  }

  @RequirePermission('org.site.create')
  @Post()
  async create(
    @Body(zodBody(createSiteSchema)) body: CreateSiteInput,
    @Req() req: HttpRequest,
  ): Promise<SiteRow> {
    return await notFoundOn404(() => createSiteService().create(body, writeContextFrom(req)))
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
