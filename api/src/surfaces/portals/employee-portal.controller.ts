import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common'
import {
  assembledPayslipQuerySchema,
  myAdvancesQuerySchema,
  myAttendanceQuerySchema,
  myLeaveBalancesQuerySchema,
  submitAdvanceRequestSchema,
  submitLeaveRequestSchema,
  type AdvanceRow,
  type AssembledPayslipQuery,
  type AssembledPayslipResponse,
  type LeaveRequestRow,
  type MeResponse,
  type MyAdvancesResponse,
  type MyAdvancesQuery,
  type MyAttendanceQuery,
  type MyAttendanceResponse,
  type MyLeaveBalancesResponse,
  type MyLeaveBalancesQuery,
  type SubmitAdvanceRequestInput,
  type SubmitLeaveRequestInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { ActorContext } from '../workflow/index.js'
import { createEmployeePortalService } from './portal.factories.js'

/**
 * `EmployeePortalController` — S-1's own surface (spec §2.10, §4, FR-EMP-12; PD-463).
 * Every route is `@RequirePermission`-guarded on `workflow.employee.view` (reads) or
 * `workflow.employee.request` (the two writes) — `employee_self_service` is the only
 * role either code is granted to (matrix.ts), so a staff account without it 403s the
 * same way an external session does on the client routes. Idempotency on the two POSTs
 * is the global `Idempotency-Key` interceptor's, not this controller's own code
 * (`payroll-leave.controller.ts`'s own header, same convention).
 */

/** Same idiom as `client-portal.controller.ts`'s own `actorContextFrom` — copied, not
 *  imported (CONVENTIONS §1). */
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

@Controller('portal/me')
export class EmployeePortalController {
  @RequirePermission('workflow.employee.view')
  @Get()
  async me(@Req() req: HttpRequest): Promise<MeResponse> {
    return createEmployeePortalService().me(actorContextFrom(req))
  }

  @RequirePermission('workflow.employee.view')
  @Get('attendance')
  async attendance(
    @Query(zodBody(myAttendanceQuerySchema)) query: MyAttendanceQuery,
    @Req() req: HttpRequest,
  ): Promise<MyAttendanceResponse> {
    return createEmployeePortalService().attendance(query.period, actorContextFrom(req))
  }

  @RequirePermission('workflow.employee.view')
  @Get('payslip')
  async payslip(
    // E2E-010: `run_id` (an earlier run version) is a staff read — the portal takes period only.
    @Query(zodBody(assembledPayslipQuerySchema.pick({ period: true }))) query: Pick<AssembledPayslipQuery, 'period'>,
    @Req() req: HttpRequest,
  ): Promise<AssembledPayslipResponse> {
    return createEmployeePortalService().payslip(query.period, actorContextFrom(req))
  }

  @RequirePermission('workflow.employee.view')
  @Get('advances')
  async advances(
    @Query(zodBody(myAdvancesQuerySchema)) query: MyAdvancesQuery,
    @Req() req: HttpRequest,
  ): Promise<MyAdvancesResponse> {
    return createEmployeePortalService().advances(actorContextFrom(req), query)
  }

  @RequirePermission('workflow.employee.view')
  @Get('leave-balances')
  async leaveBalances(
    @Query(zodBody(myLeaveBalancesQuerySchema)) query: MyLeaveBalancesQuery,
    @Req() req: HttpRequest,
  ): Promise<MyLeaveBalancesResponse> {
    return createEmployeePortalService().leaveBalances(actorContextFrom(req), query)
  }

  @RequirePermission('workflow.employee.request')
  @Post('leave-requests')
  async submitLeaveRequest(
    @Body(zodBody(submitLeaveRequestSchema)) body: SubmitLeaveRequestInput,
    @Req() req: HttpRequest,
  ): Promise<LeaveRequestRow> {
    return createEmployeePortalService().submitLeaveRequest(body, actorContextFrom(req))
  }

  @RequirePermission('workflow.employee.request')
  @Post('advance-requests')
  async submitAdvanceRequest(
    @Body(zodBody(submitAdvanceRequestSchema)) body: SubmitAdvanceRequestInput,
    @Req() req: HttpRequest,
  ): Promise<AdvanceRow> {
    return createEmployeePortalService().submitAdvanceRequest(body, actorContextFrom(req))
  }
}
