import { Controller, Get, Query, Req } from '@nestjs/common'
import {
  type ClientDepartmentsResponse,
  clientDepartmentsQuerySchema,
  type ClientDepartmentsQuery,
  clientSheetDailyQuerySchema,
  clientSheetMonthlyQuerySchema,
  type ClientSheetDailyQuery,
  type ClientSheetMonthlyQuery,
  type ClientSheetResponse,
  type ClientWorkflowReasonsResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { ActorContext } from '../workflow/index.js'
import { createClientPortalService } from './portal.factories.js'
import { readClientWorkflowReasons } from './client-workflow-reasons.service.js'

/**
 * `ClientPortalController` — C-1/C-2's two reads (spec §2.10, §4). `portals.client.view`
 * is external-realm only (PD-34/PD-454: `permissionRealm()` maps every `portals.*` code
 * to the external realm) — a staff session 403s here before either handler runs (M12
 * case 2, gates/p6/portal-scope-predicate).
 */

/** Same shape as `approval.controller.ts`'s own `actorContextFrom` (CONVENTIONS §1 — no
 *  cross-module reach for an internal helper; copied, not imported). `actingForUserId`/
 *  `delegationId` are always `null`: delegation has no meaning for a read-only client
 *  sheet (spec §2.8 is about acting AT a station, `/approvals/{station}/act`, not this
 *  route). */
function actorContextFrom(req: HttpRequest): ActorContext {
  const { principal } = requestScope(req)
  return {
    actorId: principal.userAccountId,
    actingForUserId: null,
    delegationId: null,
    realm: principal.realm,
    legalEntityId: principal.legalEntityId,
  }
}

@Controller('portal/client')
export class ClientPortalController {
  @RequirePermission('portals.client.view')
  @Get('workflow-reasons')
  async workflowReasons(@Req() req: HttpRequest): Promise<ClientWorkflowReasonsResponse> {
    return readClientWorkflowReasons(requestScope(req).principal.legalEntityId)
  }

  /** `GET /portal/client/departments` — the session's own departments (PD-473). */
  @RequirePermission('portals.client.view')
  @Get('departments')
  async departments(
    @Query(zodBody(clientDepartmentsQuerySchema)) query: ClientDepartmentsQuery,
    @Req() req: HttpRequest,
  ): Promise<ClientDepartmentsResponse> {
    return createClientPortalService().departments(actorContextFrom(req), query)
  }

  // A FRESH service per request (`notifications.controller.ts`'s own precedent) —
  // `createTestApp()` compiles the whole `AppModule` per spec file, so a factory
  // resolved at construction time would take every spec down while this module was
  // still `@Module({})`.
  @RequirePermission('portals.client.view')
  @Get('sheets/daily')
  async daily(
    @Query(zodBody(clientSheetDailyQuerySchema)) query: ClientSheetDailyQuery,
    @Req() req: HttpRequest,
  ): Promise<ClientSheetResponse> {
    return createClientPortalService().dailySheet(query, actorContextFrom(req))
  }

  @RequirePermission('portals.client.view')
  @Get('sheets/monthly')
  async monthly(
    @Query(zodBody(clientSheetMonthlyQuerySchema)) query: ClientSheetMonthlyQuery,
    @Req() req: HttpRequest,
  ): Promise<ClientSheetResponse> {
    return createClientPortalService().monthlySheet(query, actorContextFrom(req))
  }
}
