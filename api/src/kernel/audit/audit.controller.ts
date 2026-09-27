import { Controller, Get, Query, Req } from '@nestjs/common'
import { auditListQuerySchema } from '@tajwal/contracts'
import { createAuditExplorerService } from './explorer.service.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * `GET /api/audit?entity_type=&entity_id=&from=&to=` (spec §4). Thin HTTP
 * entry point for the explorer timeline (spec §2.7). It keeps the P0 response
 * envelope while the explorer applies the current caller's legal-entity scope,
 * read toggle, action/date filters and field projection.
 */
@Controller('audit')
export class AuditController {
  @RequirePermission('audit.audit_event.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<unknown>> {
    const parsed = zodBody(auditListQuerySchema).transform(query, { type: 'query' })
    const ctx = requestScope(request)
    const { rows, total_row_count } = await createAuditExplorerService().timeline({
      entityType: parsed.entity_type,
      entityId: parsed.entity_id,
      actorId: parsed.actor_id,
      action: parsed.action,
      from: parsed.from,
      to: parsed.to,
      includeReads: parsed.include_reads,
      order: parsed.order,
      page: pageOf(parsed),
      ctx,
    })
    return { rows, total_row_count, totals: {} }
  }
}
