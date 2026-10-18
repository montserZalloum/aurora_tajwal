import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common'
import { z } from 'zod'
import {
  DomainError,
  approveClosePeriodSchema,
  acknowledgeTransmittedDifferenceSchema,
  payrollPeriodsQuerySchema,
  proposeClosePeriodSchema,
  reopenPeriodSchema,
  updatePayrollSettingsSchema,
  withdrawClosePeriodSchema,
  type ApproveClosePeriodInput,
  type AcknowledgeTransmittedDifferenceInput,
  type ClosePeriodResponse,
  type CloseBlockersResponse,
  type PayrollPeriodsQuery,
  type PayrollPeriodsResponse,
  type PayrollSettings,
  type ProposeClosePeriodInput,
  type ReopenPeriodInput,
  type UpdatePayrollSettingsInput,
  type WithdrawClosePeriodInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  createAccountingPeriodService,
  createPayrollSettingsService,
} from './index.js'
import {
  closeBlockers as closeBlockersService,
  overrideBlocker as overrideBlockerService,
  type OverrideBlockerInput,
  type OverrideBlockerResponse,
} from './close/periods.service.js'
import {
  acknowledgePayrollTransmittedDifference,
  listPayrollTransmittedDifferences,
} from './run/transmitted-differences.service.js'

/**
 * `POST /payroll/periods/{id}/override-blocker` (PD-460, spec §2.6). NOT exported from
 * `@tajwal/contracts` — packages/** is out of this task's scope (P6-T11's brief), so
 * this one route's body is validated with a schema local to its controller, the same
 * `zodBody()` pipe every other route uses. The reason is mandatory (`reason_code_id`
 * OR `note`; M8's case 3/6 send a null `reason_code_id` with a `note` and expect
 * success) — `close/periods.service.ts`'s `overrideBlocker` re-asserts this at the
 * service layer too (belt-and-braces for the in-process callers this edge does not
 * cover), so the 422 here is a fast edge rejection, not the only rail.
 */
const overrideBlockerSchema = z
  .strictObject({
    queue_item_id: z.string().min(1).max(64),
    reason_code_id: z.string().min(1).max(64).nullable().default(null),
    note: z.string().max(1000).nullable().default(null),
  })
  .superRefine((body, ctx) => {
    if (!body.reason_code_id && !body.note) {
      ctx.addIssue({
        code: 'custom',
        message: 'a reason_code_id or a note is required (BR-16)',
        path: ['note'],
      })
    }
  })
type OverrideBlockerBody = z.infer<typeof overrideBlockerSchema>

/**
 * P5-T15 — the accounting-period HTTP surface (spec §4, §2.17; BR-19, FR-WFL-5).
 *
 * `GET /payroll/periods?site=&from=&to=` (P-1's matrix) · `POST …/{id}/propose-close` ·
 * `POST …/{id}/approve-close` · `POST …/{id}/withdraw-close` · `POST …/{id}/reopen` ·
 * `GET/PUT /payroll/settings`.
 *
 * Every route that addresses a period by id is `scoped()`: a foreign entity's id is the
 * same does-not-exist a missing id is — 404 in the envelope, never 403 (PD-191). The three
 * POSTs are idempotent (CONVENTIONS §4) and carry the 409 envelopes `BlockingItems`,
 * `SameActor` and `PeriodClosed`, which the domain errors already render.
 *
 * PD-353: `GET/PUT /payroll/settings` presents the gate date beside the `payroll_setting`
 * columns while the column itself stays on `legal_entity`.
 */
@Controller()
export class PayrollPeriodController {
  @RequirePermission('payroll.period.read')
  @Get('payroll/periods')
  async matrix(
    @Query(zodBody(payrollPeriodsQuerySchema)) query: PayrollPeriodsQuery,
    @Req() request: HttpRequest,
  ): Promise<PayrollPeriodsResponse> {
    return createAccountingPeriodService().matrix(requestScope(request), query)
  }

  @RequirePermission('payroll.period.propose_close')
  @HttpCode(200)
  @Post('payroll/periods/:periodId/propose-close')
  async proposeClose(
    @Param('periodId') periodId: string,
    @Body(zodBody(proposeClosePeriodSchema)) body: ProposeClosePeriodInput,
    @Req() request: HttpRequest,
  ): Promise<ClosePeriodResponse> {
    return notFound(() =>
      createAccountingPeriodService().proposeClose(periodId, body, writeContextFor(request)),
    )
  }

  @RequirePermission('payroll.period.approve_close')
  @HttpCode(200)
  @Post('payroll/periods/:periodId/approve-close')
  async approveClose(
    @Param('periodId') periodId: string,
    @Body(zodBody(approveClosePeriodSchema)) body: ApproveClosePeriodInput,
    @Req() request: HttpRequest,
  ): Promise<ClosePeriodResponse> {
    return notFound(() =>
      createAccountingPeriodService().approveClose(periodId, body, writeContextFor(request)),
    )
  }

  /**
   * E2E-009: a `proposed` month back to `open`/`reopened` — the proposer withdraws or the
   * approver sends it back, so either close permission may do it (OR-ed). A reason is
   * mandatory (`reason_code_id` or a note).
   */
  @RequirePermission('payroll.period.propose_close', 'payroll.period.approve_close')
  @HttpCode(200)
  @Post('payroll/periods/:periodId/withdraw-close')
  async withdrawClose(
    @Param('periodId') periodId: string,
    @Body(zodBody(withdrawClosePeriodSchema)) body: WithdrawClosePeriodInput,
    @Req() request: HttpRequest,
  ): Promise<ClosePeriodResponse> {
    return notFound(() =>
      createAccountingPeriodService().withdrawClose(periodId, body, writeContextFor(request)),
    )
  }

  @RequirePermission('payroll.period.reopen')
  @HttpCode(200)
  @Post('payroll/periods/:periodId/reopen')
  async reopen(
    @Param('periodId') periodId: string,
    @Body(zodBody(reopenPeriodSchema)) body: ReopenPeriodInput,
    @Req() request: HttpRequest,
  ): Promise<ClosePeriodResponse> {
    return notFound(() =>
      createAccountingPeriodService().reopen(periodId, body, writeContextFor(request)),
    )
  }

  /**
   * `GET /payroll/periods/{id}/close-blockers` (P6-T11b, spec §2.6, §4; PD-458) — the
   * blocking list `propose-close`'s own `BlockingItems` 409 already lists, read WITHOUT
   * attempting the close. `payroll.period.read`, not a sensitive permission: this is a
   * read of the same rows the matrix already shows.
   */
  @RequirePermission('payroll.period.read')
  @Get('payroll/periods/:periodId/close-blockers')
  async closeBlockers(
    @Param('periodId') periodId: string,
    @Query('department_id') departmentId: string | undefined,
    @Req() request: HttpRequest,
  ): Promise<CloseBlockersResponse> {
    return notFound(() => closeBlockersService(periodId, writeContextFor(request), departmentId))
  }

  @RequirePermission('payroll.settlement.read')
  @Get('payroll/transmitted-differences')
  async transmittedDifferences(@Req() request: HttpRequest) {
    return listPayrollTransmittedDifferences(requestScope(request))
  }

  @RequirePermission('payroll.settlement.settle')
  @HttpCode(200)
  @Post('payroll/transmitted-differences/:differenceId/acknowledge')
  async acknowledgeTransmittedDifference(
    @Param('differenceId') differenceId: string,
    @Body(zodBody(acknowledgeTransmittedDifferenceSchema)) body: AcknowledgeTransmittedDifferenceInput,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFound(() =>
      acknowledgePayrollTransmittedDifference(differenceId, body, {
        ...writeContextFor(request),
        scope: requestScope(request),
      }),
    )
  }

  /** `POST /payroll/periods/{id}/override-blocker` (PD-460, spec §2.6) — sensitive. */
  @RequirePermission('payroll.period.override_blocker')
  @HttpCode(200)
  @Post('payroll/periods/:periodId/override-blocker')
  async overrideBlocker(
    @Param('periodId') periodId: string,
    @Body(zodBody(overrideBlockerSchema)) body: OverrideBlockerBody,
    @Req() request: HttpRequest,
  ): Promise<OverrideBlockerResponse> {
    return notFound(() =>
      overrideBlockerService(periodId, body satisfies OverrideBlockerInput, writeContextFor(request)),
    )
  }

  @RequirePermission('payroll.settings.read')
  @Get('payroll/settings')
  async settings(@Req() request: HttpRequest): Promise<PayrollSettings> {
    return createPayrollSettingsService().get(requestScope(request))
  }

  @RequirePermission('payroll.settings.manage')
  @Put('payroll/settings')
  async updateSettings(
    @Body(zodBody(updatePayrollSettingsSchema)) body: UpdatePayrollSettingsInput,
    @Req() request: HttpRequest,
  ): Promise<PayrollSettings> {
    return createPayrollSettingsService().update(body, writeContextFor(request))
  }
}

/** A foreign-entity or missing id is a 404 in the envelope, never a 403. */
async function notFound<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (
      !(error instanceof DomainError) &&
      error instanceof Error &&
      error.message.includes('does not exist')
    ) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

function writeContextFor(request: HttpRequest): WriteContext & { legalEntityId: string } {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}
