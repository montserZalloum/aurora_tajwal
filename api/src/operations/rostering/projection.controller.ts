import { Controller, Get, Query, Req } from '@nestjs/common'
import {
  requiredHoursQuerySchema,
  rosterHoursQuerySchema,
  type RequiredHoursQuery,
  type RequiredHoursResponse,
  type RosterHoursQuery,
  type RosterHoursResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createProjectionService } from './index.js'

/**
 * `GET /required-hours` · `GET /roster-hours` (spec §4, PRD-INV-2, PRD-INV-22). P2-T09.
 *
 * `GET` and NOTHING ELSE — the absence of a `PUT`/`POST`/`PATCH`/`DELETE` on these two
 * routes IS the control (PRD-INV-2's first, load-bearing mechanism):
 * `inv-02-no-write-path.spec.ts` reads the real Express router and refuses a mutating
 * method here on principle, not by convention.
 *
 * Query validation reuses `zodBody()` (`platform/http/validation.pipe.ts`) applied to
 * `@Query()` rather than `@Body()` — the pipe takes `unknown` and validates against a Zod
 * schema whichever parameter decorator hands it to, so this is the SAME `422
 * ValidationFailed` envelope every mutating endpoint's body gets, and `face`'s Zod default
 * (`'payroll'`) is what answers a caller who omits it.
 */
@Controller()
export class ProjectionController {
  @RequirePermission('rostering.projection.read')
  @Get('required-hours')
  async requiredHours(
    @Query(zodBody(requiredHoursQuerySchema)) query: RequiredHoursQuery,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<RequiredHoursResponse>> {
    const result = await createProjectionService().requiredHours(requestScope(request), query)
    return { rows: result.rows, total_row_count: result.total_row_count, totals: result.totals }
  }

  @RequirePermission('rostering.projection.read')
  @Get('roster-hours')
  async rosterHours(
    @Query(zodBody(rosterHoursQuerySchema)) query: RosterHoursQuery,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<RosterHoursResponse>> {
    const result = await createProjectionService().rosterHours(requestScope(request), query)
    return { rows: result.rows, total_row_count: result.total_row_count, totals: result.totals }
  }
}
