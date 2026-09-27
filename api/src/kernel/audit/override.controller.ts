import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import {
  approveStandingOverrideMigrationRequestSchema,
  overrideAuditListQuerySchema,
  standingOverrideMigrationRequestSchema,
  type ApproveStandingOverrideMigrationRequest,
  type StandingOverrideMigrationRequest,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createStandingOverrideMigrationService } from '../../surfaces/migration/index.js'

/**
 * `GET /api/overrides/audit?subject=` (spec §4). Read-only listing over `"override"`
 * (migration 0004). The propose/approve/reject/apply/void state machine lives
 * in the LANDED `OverrideService` (kernel/audit/index.ts) and is exercised
 * elsewhere (`audit-spine.spec.ts`); this controller only answers the list
 * shape the pagination gate requires — no P0 gate spec drives a write here.
 *
 * PD-425 (P5-FIX-18) moved this route to `/overrides/audit`: the payroll override
 * surface (`money/payroll/payroll-override.controller.ts`) now owns `GET /overrides`
 * — the scoped line list the P-4 strip reads under `payroll.override.read` — and two
 * controllers cannot answer one method/path pair (the first registered wins).
 */
type OverrideRow = {
  id: string
  subject_ref: Record<string, unknown>
  computed_value: unknown
  applied_value: unknown
  money_effect: string | null
  reason_code_id: string
  note: string | null
  status: string
  proposed_by: string
  proposed_at: Date
  approved_by: string | null
}

@Controller('overrides')
export class OverrideController {
  @RequirePermission('audit.override.read')
  @Get('audit')
  async list(@Query() query: Record<string, string>): Promise<ListResponse<OverrideRow>> {
    const parsed = zodBody(overrideAuditListQuerySchema).transform(query, { type: 'query' })
    const subject = parsed.subject
    const where = subject ? 'subject_ref @> $1::jsonb' : undefined
    const values = subject ? [JSON.stringify({ person_id: subject })] : []
    return pagedList<OverrideRow>(appPool(), {
      select: 'id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note, status, proposed_by, proposed_at, approved_by',
      from: '"override"',
      where,
      values,
      orderBy: ['proposed_at DESC', 'id DESC'],
      page: pageOf(parsed),
    })
  }

  @RequirePermission('audit.override.migrate')
  @Post('migrate')
  async migrate(
    @Body(zodBody(standingOverrideMigrationRequestSchema)) body: StandingOverrideMigrationRequest,
    @Req() request: HttpRequest,
  ) {
    return createStandingOverrideMigrationService().migrate(body.rows, writeContextFor(request, body.reason))
  }

  @RequirePermission('audit.override.approve')
  @HttpCode(200)
  @Post('migrate/:migration_id/approve')
  async approveMigration(
    @Param('migration_id') migrationId: string,
    @Body(zodBody(approveStandingOverrideMigrationRequestSchema)) body: ApproveStandingOverrideMigrationRequest,
    @Req() request: HttpRequest,
  ) {
    const context = writeContextFor(request, body.reason)
    return createStandingOverrideMigrationService().approve(migrationId, context, body.reason ?? '')
  }
}

function writeContextFor(request: HttpRequest, reason?: string) {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    reason,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    permissions: scope.principal.permissions,
    scopeContext: scope,
  }
}
