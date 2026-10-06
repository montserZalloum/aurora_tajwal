import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import {
  assembledPayslipQuerySchema,
  freezePayrollRunSchema,
  payrollRunPayslipsQuerySchema,
  payrollRunsQuerySchema,
  startPayrollRunSchema,
  type AssembledPayslipQuery,
  type AssembledPayslipResponse,
  type FreezePayrollRunResponse,
  type FreezePayrollRunInput,
  type PayrollRunDiffResponse,
  type PayrollRunPayslipsQuery,
  type PayrollRunPayslipsResponse,
  type PayrollRunResponse,
  type PayrollRunsQuery,
  type PayrollRunsResponse,
  type PayslipResponse,
  type PayslipTraceResponse,
  type StartPayrollRunInput,
  type StartPayrollRunResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  createPayrollDiffService,
  createPayrollRunService,
} from './index.js'
import { createPayrollSlipReadService } from './run/reads.js'

/**
 * P5-T05 — the payroll run HTTP surface (spec §4). Seven run routes and three slip reads;
 * the permission guard uses `payroll.run.compute` for start, `payroll.run.freeze` for freeze, `payroll.run.read`
 * for the run reads and `payroll.payslip.read` for the slip reads.
 *
 * A `PeriodClosed` is a `DomainError` carried to the envelope filter as a 409; a row in
 * another legal entity is the SAME does-not-exist a missing id is (never a 403).
 */
@Controller()
export class PayrollRunController {
  @RequirePermission('payroll.run.compute')
  @Post('payroll/runs')
  async start(
    @Body(zodBody(startPayrollRunSchema)) body: StartPayrollRunInput,
    @Req() request: HttpRequest,
  ): Promise<StartPayrollRunResponse> {
    return createPayrollRunService().start(body, writeContextFor(request))
  }

  @RequirePermission('payroll.run.read')
  @Get('payroll/runs')
  async list(
    @Query(zodBody(payrollRunsQuerySchema)) query: PayrollRunsQuery,
    @Req() request: HttpRequest,
  ): Promise<PayrollRunsResponse> {
    return createPayrollRunService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.run.read')
  @Get('payroll/runs/:runId')
  async get(
    @Param('runId') runId: string,
    @Req() request: HttpRequest,
  ): Promise<PayrollRunResponse> {
    return notFound(() => createPayrollRunService().get(requestScope(request), runId))
  }

  @RequirePermission('payroll.run.read')
  @Get('payroll/runs/:runId/payslips')
  async payslips(
    @Param('runId') runId: string,
    @Query(zodBody(payrollRunPayslipsQuerySchema)) query: PayrollRunPayslipsQuery,
    @Req() request: HttpRequest,
  ): Promise<PayrollRunPayslipsResponse> {
    return notFound(() => createPayrollRunService().payslips(requestScope(request), runId, query))
  }

  @RequirePermission('payroll.run.read')
  @Get('payroll/runs/:runA/diff/:runB')
  async diff(
    @Param('runA') runA: string,
    @Param('runB') runB: string,
    @Req() request: HttpRequest,
  ): Promise<PayrollRunDiffResponse> {
    return notFound(() => createPayrollDiffService().diff(requestScope(request), runA, runB))
  }

  @RequirePermission('payroll.run.freeze')
  @Post('payroll/runs/:runId/freeze')
  async freeze(
    @Param('runId') runId: string,
    @Body(zodBody(freezePayrollRunSchema)) body: FreezePayrollRunInput,
    @Req() request: HttpRequest,
  ): Promise<FreezePayrollRunResponse> {
    return notFound(() => createPayrollRunService().freeze(runId, body, writeContextFor(request)))
  }

  @RequirePermission('payroll.payslip.read')
  @Get('payslips/:payslipId')
  async payslip(
    @Param('payslipId') payslipId: string,
    @Req() request: HttpRequest,
  ): Promise<PayslipResponse> {
    return notFound(() => createPayrollSlipReadService().payslip(requestScope(request), payslipId))
  }

  @RequirePermission('payroll.payslip.read')
  @Get('payslips/:payslipId/trace')
  async trace(
    @Param('payslipId') payslipId: string,
    @Req() request: HttpRequest,
  ): Promise<PayslipTraceResponse> {
    return notFound(() => createPayrollSlipReadService().trace(requestScope(request), payslipId))
  }

  @RequirePermission('payroll.payslip.read')
  @Get('persons/:personId/payslip')
  async personPayslip(
    @Param('personId') personId: string,
    @Query(zodBody(assembledPayslipQuerySchema)) query: AssembledPayslipQuery,
    @Req() request: HttpRequest,
  ): Promise<AssembledPayslipResponse> {
    return notFound(() =>
      createPayrollSlipReadService().assembled(requestScope(request), personId, query.period, {
        ...(query.run_id !== undefined ? { runId: query.run_id } : {}),
        includeVersions: true,
      }),
    )
  }
}

/** A foreign-entity or missing id is a 404 in the envelope, never a 403. */
async function notFound<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function writeContextFor(
  request: HttpRequest,
): WriteContext & { legalEntityId: string; permissions: readonly string[] } {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
    permissions: scope.principal.permissions,
  }
}
