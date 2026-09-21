import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  closeAssignmentSchema,
  listAssignmentsQuerySchema,
  putAssignmentSchema,
  type AssignmentRow,
  type CloseAssignmentInput,
  type ListAssignmentsQuery,
  type PutAssignmentInput,
  type PutAssignmentResult,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createAssignmentService } from './index.js'
import { notFoundOn404, writeContextFrom } from './assignment-support.js'

/**
 * `GET/PUT /assignments` · `POST /assignments/{id}/close` (spec §4, PD-77). P2-T06.
 *
 * `PUT /assignments` takes `employment_contract_id` and `roster_pattern_id` — PD-77: the
 * Zod contract wins over spec §4's prose table, which still writes `contract_id`/`pattern_id`.
 */
@Controller('assignments')
export class AssignmentController {
  @RequirePermission('rostering.assignment.read')
  @Get()
  async list(
    @Query(zodBody(listAssignmentsQuerySchema)) query: ListAssignmentsQuery,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<AssignmentRow>> {
    const result = await createAssignmentService().list(requestScope(request), query)
    return { rows: result.rows, total_row_count: result.total_row_count, totals: result.totals }
  }

  /**
   * A `valid_from` inside a standing segment SPLITS it (R-5's drag): the standing
   * segment's `valid_to` becomes the split date and a new segment opens from it, and
   * BOTH are returned. A colliding range is `409 AssignmentOverlap`, translated from the
   * database's own `EXCLUDE` — never pre-checked (`assignment-support.ts`).
   */
  @RequirePermission('rostering.assignment.write')
  @Put()
  async put(
    @Body(zodBody(putAssignmentSchema)) body: PutAssignmentInput,
    @Req() request: HttpRequest,
  ): Promise<PutAssignmentResult> {
    return await notFoundOn404(() =>
      createAssignmentService().put(body, writeContextFrom(request, body.reason ?? undefined)),
    )
  }

  /** Sets `valid_to` and keeps the row — there is no DELETE grant on this table (INV-10). */
  @RequirePermission('rostering.assignment.close')
  @Post(':id/close')
  async close(
    @Param('id') id: string,
    @Body(zodBody(closeAssignmentSchema)) body: CloseAssignmentInput,
    @Req() request: HttpRequest,
  ): Promise<AssignmentRow> {
    return await notFoundOn404(() =>
      createAssignmentService().close(id, body, writeContextFrom(request, body.reason ?? undefined)),
    )
  }
}
