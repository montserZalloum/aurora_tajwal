import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createSpecialPeriodSchema,
  listSpecialPeriodsQuerySchema,
  updateSpecialPeriodSchema,
  type CreateSpecialPeriodInput,
  type ListSpecialPeriodsQuery,
  type SpecialPeriodRow,
  type UpdateSpecialPeriodInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from './calendar-support.js'
import { createSpecialPeriodService } from './index.js'

/**
 * `GET/POST/PUT /special-periods` (phase-2 spec §4, §1.4, §2.5).
 *
 * 409 on an overlapping window is the service's job (`withSpecialPeriodOverlapMapped`,
 * `special-period.service.ts`) — this controller only shapes the request and forwards
 * the `WriteContext`/`ScopeContext` the service needs.
 */
@Controller('special-periods')
export class SpecialPeriodController {
  @RequirePermission('rostering.special_period.read')
  @Get()
  async list(
    @Query(zodBody(listSpecialPeriodsQuerySchema)) query: ListSpecialPeriodsQuery,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<SpecialPeriodRow>> {
    return await createSpecialPeriodService().list(requestScope(req), query)
  }

  /** `SpecialPeriodService` has no `get(id)` (its `index.ts` interface is fixed); routed via `list()`. */
  @RequirePermission('rostering.special_period.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<SpecialPeriodRow> {
    return await notFoundOn404(async () => {
      const { rows } = await createSpecialPeriodService().list(
        requestScope(req),
        listSpecialPeriodsQuerySchema.parse({ id }),
      )
      const row = rows[0]
      if (!row) throw new Error(`special period ${id} does not exist`)
      return row
    })
  }

  @RequirePermission('rostering.special_period.write')
  @Post()
  async create(
    @Body(zodBody(createSpecialPeriodSchema)) body: CreateSpecialPeriodInput,
    @Req() req: HttpRequest,
  ): Promise<SpecialPeriodRow> {
    return await createSpecialPeriodService().create(body, writeContextFrom(req))
  }

  @RequirePermission('rostering.special_period.write')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateSpecialPeriodSchema)) body: UpdateSpecialPeriodInput,
    @Req() req: HttpRequest,
  ): Promise<SpecialPeriodRow> {
    return await notFoundOn404(() => createSpecialPeriodService().update(id, body, writeContextFrom(req)))
  }
}
