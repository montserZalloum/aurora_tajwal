import { Controller, Get, Param, Query, Req } from '@nestjs/common'
import {
  type AuditExplorerActorsResponse,
  auditExplorerEntitiesQuerySchema,
  type AuditExplorerEntitiesQuery,
  type AuditExplorerEntitiesResponse,
  type AuditExplorerDiffResponse,
} from '@tajwal/contracts'
import { createAuditExplorerService } from './explorer.service.js'
import { pageOf } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { HttpRequest } from '../../platform/http/http-request.js'

/** Entity picker and server-projected event detail for RP-4 (spec §2.7, R-12/A-20/A-22). */
@Controller('audit')
export class AuditExplorerController {
  @RequirePermission('audit.audit_event.read')
  @Get('actors')
  async actors(@Req() request: HttpRequest): Promise<AuditExplorerActorsResponse> {
    return createAuditExplorerService().actors(requestScope(request))
  }

  @RequirePermission('audit.audit_event.read')
  @Get('entities')
  async entities(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<AuditExplorerEntitiesResponse> {
    const parsed = zodBody(auditExplorerEntitiesQuerySchema).transform(query, { type: 'query' })
    const ctx = requestScope(request)
    return createAuditExplorerService().entities({
      type: parsed.type,
      q: parsed.q,
      page: pageOf(parsed as AuditExplorerEntitiesQuery),
      ctx,
    })
  }

  @RequirePermission('audit.audit_event.read')
  @Get(':eventId/diff')
  async diff(
    @Param('eventId') eventId: string,
    @Req() request: HttpRequest,
  ): Promise<AuditExplorerDiffResponse> {
    return createAuditExplorerService().diff(eventId, requestScope(request))
  }
}
