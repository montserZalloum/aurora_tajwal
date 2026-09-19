import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  closeDepartmentSchema,
  createDepartmentSchema,
  updateDepartmentSchema,
  type CloseDepartmentInput,
  type CreateDepartmentInput,
  type DepartmentRow,
  type UpdateDepartmentInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDepartmentService } from './index.js'
import { boolParam, notFoundOn404, writeContextFrom } from './support.js'

/**
 * `POST /departments` · `PUT /departments/{id}` · `POST /departments/{id}/close`
 * (spec §4). `GET /sites/{id}/departments?as_of=` (`SiteController`) is A-2's own
 * site-scoped list; `GET /departments?site=&as_of=` below is the flat cross-site one —
 * a data-scope grant (A13Users, §2.8) picks a department by id with no site chosen
 * first, so it needs a list that is not nested under one.
 */
@Controller('departments')
export class DepartmentController {
  @RequirePermission('org.department.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<DepartmentRow>> {
    const rows = await createDepartmentService().list({
      siteId: query['site'],
      asOf: query['as_of'],
      includeClosed: boolParam(query, 'include_closed'),
    })
    return { rows, total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('org.department.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<DepartmentRow> {
    return await notFoundOn404(() => createDepartmentService().get(id))
  }

  /** Also the way a department REOPENS: same `site_id` and `code`, a later `opened_on`. */
  @RequirePermission('org.department.create')
  @Post()
  async create(
    @Body(zodBody(createDepartmentSchema)) body: CreateDepartmentInput,
    @Req() req: HttpRequest,
  ): Promise<DepartmentRow> {
    return await createDepartmentService().create(body, writeContextFrom(req))
  }

  @RequirePermission('org.department.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateDepartmentSchema)) body: UpdateDepartmentInput,
    @Req() req: HttpRequest,
  ): Promise<DepartmentRow> {
    return await notFoundOn404(() => createDepartmentService().update(id, body, writeContextFrom(req)))
  }

  /** Sensitive (§5.8): `reason` is mandatory and lands in the audit event with the actor. */
  @RequirePermission('org.department.close')
  @Post(':id/close')
  async close(
    @Param('id') id: string,
    @Body(zodBody(closeDepartmentSchema)) body: CloseDepartmentInput,
    @Req() req: HttpRequest,
  ): Promise<DepartmentRow> {
    return await notFoundOn404(() =>
      createDepartmentService().close(id, body, writeContextFrom(req, body.reason)),
    )
  }
}
