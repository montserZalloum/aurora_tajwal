import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common'
import {
  approveStandingOverrideMigrationRequestSchema,
  standingOverrideMigrationRequestSchema,
  type ApproveStandingOverrideMigrationRequest,
  type StandingOverrideMigrationRequest,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createStandingOverrideMigrationService } from './index.js'

/**
 * R-16's two-hands standing-override migration (`POST /overrides/migrate`,
 * `POST /overrides/migrate/{migration_id}/approve`, W2-1). It lives in surfaces/, not on the
 * kernel audit controller: kernel never imports surfaces (CONVENTIONS §1, the p6 arrow gate).
 * The paths share the `overrides` prefix with kernel/audit and payroll's controllers without
 * colliding (`migrate…` vs `audit` / `:id/approve`).
 */
@Controller('overrides')
export class OverrideMigrationController {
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
