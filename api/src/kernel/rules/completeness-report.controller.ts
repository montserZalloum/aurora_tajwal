import { Body, Controller, Get, NotFoundException, Param, Post, Req } from '@nestjs/common'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { createContractCohortSource } from '../identity/index.js'
import { createCompletenessChecker } from './index.js'
import type { CompletenessReport } from './index.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /completeness-reports/{id}` · `POST /completeness-reports/{id}/acknowledge`.
 *
 * The acknowledgement route is the half of guardrail 3 that a person has to walk
 * through. A warning that cannot be accepted by name is a warning that either
 * blocks activation forever or gets ignored, and both of those end with somebody
 * routing around the check. gate.md §3.4 asks an operator to acknowledge the flat-OT
 * warning in the running app, which needs an endpoint to acknowledge it through.
 */
@Controller('completeness-reports')
export class CompletenessReportController {
  @RequirePermission('rules.completeness_check.run')
  @Get(':id')
  async get(@Param('id') id: string): Promise<Record<string, unknown>> {
    const { rows } = await appPool().query<Record<string, unknown>>(
      `SELECT id, rule_set_id, version_hash, ran_at::text AS ran_at, ran_by,
              cohort_count, error_count, warning_count, rows,
              acknowledged_warnings, acknowledged_by, acknowledged_at::text AS acknowledged_at
         FROM completeness_report WHERE id = $1`,
      [id],
    )
    const report = rows[0]
    if (!report) throw new NotFoundException(`completeness report ${id} does not exist`)
    return report
  }

  /**
   * `warningKeys` is the FULL set the caller accepts, not a delta — the service
   * replaces the stored array rather than merging into it. That is deliberate:
   * an acknowledgement is a statement about the whole report as the person read it,
   * and merging would let two people each accept half of something neither of them
   * saw in full.
   *
   * RE-009: this used to read `body.warnings` while the client
   * (`app/src/api/rules.ts`'s `useAcknowledgeCompletenessWarnings`) has always sent
   * `{ warningKeys }` — the field was always `undefined`, so every acknowledgement
   * silently stored an empty set (a 201, `acknowledged_by` set, `acknowledged_warnings:
   * []`) with nothing on the wire to say so.
   */
  @RequirePermission('rules.completeness_report.acknowledge')
  @Post(':id/acknowledge')
  async acknowledge(
    @Param('id') id: string,
    @Body() body: { warningKeys?: string[] },
    @Req() request: HttpRequest,
  ): Promise<CompletenessReport> {
    return createCompletenessChecker({ cohorts: createContractCohortSource() }).acknowledge(
      id,
      body?.warningKeys ?? [],
      requestScope(request).principal.userAccountId,
    )
  }
}
