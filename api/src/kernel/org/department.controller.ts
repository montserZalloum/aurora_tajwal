import { Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common'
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
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDepartmentService } from './index.js'
import { notFoundOn404, writeContextFrom } from './support.js'

/**
 * `POST /departments` · `PUT /departments/{id}` · `POST /departments/{id}/close`
 * (spec §4). Listing is the site's own `GET /sites/{id}/departments?as_of=`
 * (`SiteController`) — a department has no meaning outside the site it belongs to.
 */
@Controller('departments')
export class DepartmentController {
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
