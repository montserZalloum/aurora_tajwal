import { Controller, Get, Query } from '@nestjs/common'
import { auditListQuerySchema } from '@tajwal/contracts'
import { createAuditWriter } from './index.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'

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
    const parsed = zodBody(auditListQuerySchema).transform(query, { type: 'query' })
    const { rows, total_row_count } = await createAuditWriter().query({
      entityType: parsed.entity_type,
      entityId: parsed.entity_id,
      actorId: parsed.actor_id,
      from: parsed.from,
      to: parsed.to,
      page: pageOf(parsed),
    })
    return { rows, total_row_count, totals: {} }
  }
}
