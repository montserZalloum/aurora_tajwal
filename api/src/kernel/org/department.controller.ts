import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  closeDepartmentSchema,
  createDepartmentSchema,
  departmentListQuerySchema,
  updateDepartmentSchema,
  type CloseDepartmentInput,
  type CreateDepartmentInput,
  type DepartmentRow,
  type UpdateDepartmentInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDepartmentService } from './index.js'
import { notFoundOn404, writeContextFrom } from './support.js'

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
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<DepartmentRow>> {
    const parsed = zodBody(departmentListQuerySchema).transform(query, { type: 'query' })
    return createDepartmentService().listPage(
      {
        siteId: parsed.site,
        asOf: parsed.as_of,
        includeClosed: parsed.include_closed === 'true',
      },
      pageOf(parsed),
      requestScope(req),
    )
  }

  @RequirePermission('org.department.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<DepartmentRow> {
    return await notFoundOn404(() => createDepartmentService().get(id, requestScope(req)))
  }

  /** Also the way a department reopens: pass the closed row's id and a later `opened_on`. */
  @RequirePermission('org.department.create')
  @Post()
  async create(
    @Body(zodBody(createDepartmentSchema)) body: CreateDepartmentInput,
    @Req() req: HttpRequest,
  ): Promise<DepartmentRow> {
    return await notFoundOn404(() => createDepartmentService().create(body, writeContextFrom(req)))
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
