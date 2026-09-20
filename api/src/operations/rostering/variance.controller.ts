import { Controller, Get, Query, Req } from '@nestjs/common'
import { pageQuerySchema, varianceQuerySchema, type VarianceRow } from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { createDeclarationService } from './index.js'

/**
 * `GET /roster-variance` (BR-24, spec §2.7). Heads and seconds only — declared vs
 * employed, per department and period — and NO `priced` FIELD: pricing and the
 * coverage-commitment report are phase 7 (`B-4`, third meeting §4.5).
 *
 * `DeclarationService.variance()` (`variance.ts`) returns the WHOLE filtered set, so
 * `total_row_count` and `totals` are computed over every matching department before this
 * handler narrows `rows` to the requested page (CONVENTIONS §4, INV-9: pagination is a
 * display concern, never a smaller count).
 */
@Controller('roster-variance')
export class VarianceController {
  @RequirePermission('rostering.variance.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<VarianceRow>> {
    const parsed = varianceQuerySchema.parse({
      ...(query['contract'] ? { contract: query['contract'] } : {}),
      ...(query['department'] ? { department: query['department'] } : {}),
      period: query['period'],
    })
    const result = await createDeclarationService().variance(requestScope(request), parsed)
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    return {
      rows: result.rows.slice(offset, offset + limit),
      total_row_count: result.total_row_count,
      totals: result.totals,
    }
  }
}
