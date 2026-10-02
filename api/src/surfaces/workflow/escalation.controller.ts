import { Controller, Get, Query, Req } from '@nestjs/common'
import {
  approvalStatsQuerySchema,
  type ApprovalStatsQuery,
  type ApprovalStatsResponse,
  type QueueSlasResponse,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { queueSlasRead } from './escalation.job.js'
import { createEscalationJob } from './index.js'

/**
 * `EscalationController` — `GET /approvals/stats`, `GET /queue-slas` (spec §4, A-14/A-19;
 * P6-T09).
 */
@Controller()
export class EscalationController {
  /**
   * TENANCY: `department_id` is a QUERY FILTER, not a by-id path segment — M9 case 4's own
   * header states that no dedicated tenancy probe applies to this route's shape
   * (ORCHESTRATION §2.5 A's tenancy row is about addressing a row BY ID; CONVENTIONS §5
   * likewise). This handler still refuses to answer with a foreign entity's aggregate: a
   * `department_id` outside the caller's own `legal_entity_id` gets the SAME empty
   * `{stations: [], departments: []}` an in-scope-but-quiet department would — the
   * "a filtered list read the caller cannot see comes back empty, never 404 or 403" reading
   * (there is no single row here to say does-not-exist about, unlike `history`/`get`'s
   * by-id 404s in `approval.controller.ts`).
   */
  @RequirePermission('workflow.approval.read')
  @Get('approvals/stats')
  async stats(
    @Query(zodBody(approvalStatsQuerySchema)) query: ApprovalStatsQuery,
    @Req() req: HttpRequest,
  ): Promise<ApprovalStatsResponse> {
    const { principal } = requestScope(req)
    if (query.department_id) {
      const { rows } = await appPool().query<{ legal_entity_id: string }>(
        'SELECT legal_entity_id FROM department WHERE id = $1',
        [query.department_id],
      )
      const owning = rows[0]?.legal_entity_id
      if (owning === undefined || owning !== principal.legalEntityId) {
        return { stations: [], departments: [] }
      }
    }
    return createEscalationJob().stats({ department_id: query.department_id }, principal.legalEntityId)
  }

  @RequirePermission('workflow.queue_sla.read')
  @Get('queue-slas')
  async queueSlas(@Req() req: HttpRequest): Promise<QueueSlasResponse> {
    return queueSlasRead(requestScope(req).principal.legalEntityId)
  }
}
