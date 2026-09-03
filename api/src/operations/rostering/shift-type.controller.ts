import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createShiftTypeSchema,
  updateShiftTypeSchema,
  type CreateShiftTypeInput,
  type ShiftTypeRow,
  type UpdateShiftTypeInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from './generator-support.js'
import { createShiftTypeService } from './index.js'

/**
 * `GET/POST/PUT /shift-types[/{id}]` · `POST /shift-types/{id}/retire` (spec §4). The
 * window/handover shape R-1's live hint reads is validated by `createShiftTypeSchema`
 * (packages/contracts) before it ever reaches the service, and archival — never a delete
 * (INV-10) — is the only way a shift type stops being offered to a new cycle.
 */
@Controller('shift-types')
export class ShiftTypeController {
  @RequirePermission('rostering.shift_type.read')
  @Get()
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<ShiftTypeRow>> {
    return createShiftTypeService().list(requestScope(req), {
      site: query['site'],
      include_retired: query['include_retired'] === 'true',
    })
  }

  @RequirePermission('rostering.shift_type.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<ShiftTypeRow> {
    return await notFoundOn404(() => createShiftTypeService().get(id, requestScope(req)))
  }

  @RequirePermission('rostering.shift_type.write')
  @Post()
  async create(
    @Body(zodBody(createShiftTypeSchema)) body: CreateShiftTypeInput,
    @Req() req: HttpRequest,
  ): Promise<ShiftTypeRow> {
    return createShiftTypeService().create(body, writeContextFrom(req))
  }

  @RequirePermission('rostering.shift_type.write')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateShiftTypeSchema)) body: UpdateShiftTypeInput,
    @Req() req: HttpRequest,
  ): Promise<ShiftTypeRow> {
    return await notFoundOn404(() => createShiftTypeService().update(id, body, writeContextFrom(req)))
  }

  @RequirePermission('rostering.shift_type.retire')
  @Post(':id/retire')
  async retire(@Param('id') id: string, @Req() req: HttpRequest): Promise<ShiftTypeRow> {
    return await notFoundOn404(() => createShiftTypeService().retire(id, writeContextFrom(req)))
  }
}
