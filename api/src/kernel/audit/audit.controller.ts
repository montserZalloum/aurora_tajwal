import { Controller, Get, Query } from '@nestjs/common'
import { pageQuerySchema } from '@tajwal/contracts'
import { createAuditWriter } from './index.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/audit?entity_type=&entity_id=&from=&to=` (spec §4). Thin HTTP
 * wrapper over the LANDED `AuditWriter.query()` (kernel/audit/index.ts,
 * P0-T06), which already returns `{ rows, total_row_count }` computed over the
 * full filtered set (INV-9) — this layer only adds the `totals` key CONVENTIONS
 * §4's list shape requires and that an audit log, having no money of its own,
 * has nothing to put in.
 */
@Controller('audit')
export class AuditController {
  @RequirePermission('audit.audit_event.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<unknown>> {
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    const { rows, total_row_count } = await createAuditWriter().query({
      entityType: stringParam(query, 'entity_type'),
      entityId: stringParam(query, 'entity_id'),
      from: stringParam(query, 'from'),
      to: stringParam(query, 'to'),
      limit,
      offset,
    })
    return { rows, total_row_count, totals: {} }
  }
}
