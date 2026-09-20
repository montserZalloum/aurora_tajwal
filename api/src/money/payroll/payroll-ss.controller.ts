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
import {
  acknowledgeSsWarningSchema,
  DomainError,
  overrideSsAssessmentSchema,
  putSsWageBoundSchema,
  ssAssessmentsQuerySchema,
  ssWageBoundsQuerySchema,
  type AcknowledgeSsWarningInput,
  type OverrideSsAssessmentInput,
  type PutSsWageBoundInput,
  type SsAssessmentsQuery,
  type SsAssessmentsResponse,
  type SsWageBoundsResponse,
  type SsWageBoundsQuery,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createSsAssessmentService, createSsWageBoundService } from './index.js'

/**
 * P5-T10 — the social-security HTTP surface (spec §4, §2.9, §3; P-8; tasks.md T10).
 *
 * FIVE routes:
 *   · `GET /ss-assessments?period=&site=&warning=` — P-8's rows (permission `payroll.ss.read`).
 *   · `POST /ss-assessments/{person}/{month}/override` — the enrolment/coverage override,
 *     sensitive, reason required (`payroll.ss.override`).
 *   · `POST /ss-assessments/{person}/{month}/acknowledge-warning` — the reason is
 *     MANDATORY: the contract's Zod makes its absence a 422 before the handler runs
 *     (`payroll.ss.acknowledge_warning`).
 *   · `GET /ss-wage-bounds` · `PUT /ss-wage-bounds` — the effective-dated statutory
 *     bounds, admin and sensitive (`payroll.ss.manage_bounds`).
 *
 * TENANCY. Every route addresses a person by id; a foreign entity's person is the same
 * does-not-exist a missing id is — 404 in the envelope, never 403 (CONVENTIONS §5,
 * PD-164/PD-191).
 */
@Controller()
export class PayrollSsController {
  @RequirePermission('payroll.ss.read')
  @Get('ss-assessments')
  async listAssessments(
    @Query(zodBody(ssAssessmentsQuerySchema)) query: SsAssessmentsQuery,
    @Req() request: HttpRequest,
  ): Promise<SsAssessmentsResponse> {
    return createSsAssessmentService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.ss.override')
  @HttpCode(200)
  @Post('ss-assessments/:personId/:month/override')
  async overrideAssessment(
    @Param('personId') personId: string,
    @Param('month') month: string,
    @Body(zodBody(overrideSsAssessmentSchema)) body: OverrideSsAssessmentInput,
    @Req() request: HttpRequest,
  ): Promise<unknown> {
    return notFound(() =>
      createSsAssessmentService().override(personId, month, body, writeContextFor(request)),
    )
  }

  @RequirePermission('payroll.ss.acknowledge_warning')
  @HttpCode(200)
  @Post('ss-assessments/:personId/:month/acknowledge-warning')
  async acknowledgeWarning(
    @Param('personId') personId: string,
    @Param('month') month: string,
    @Body(zodBody(acknowledgeSsWarningSchema)) body: AcknowledgeSsWarningInput,
    @Req() request: HttpRequest,
  ): Promise<unknown> {
    return notFound(() =>
      createSsAssessmentService().acknowledgeWarning(personId, month, body, writeContextFor(request)),
    )
  }

  @RequirePermission('payroll.ss.manage_bounds')
  @Get('ss-wage-bounds')
  async listWageBounds(
    @Query(zodBody(ssWageBoundsQuerySchema)) query: SsWageBoundsQuery,
    @Req() request: HttpRequest,
  ): Promise<SsWageBoundsResponse> {
    return createSsWageBoundService().list(requestScope(request), query)
  }

  @RequirePermission('payroll.ss.manage_bounds')
  @Put('ss-wage-bounds')
  async putWageBound(
    @Body(zodBody(putSsWageBoundSchema)) body: PutSsWageBoundInput,
    @Req() request: HttpRequest,
  ): Promise<SsWageBoundsResponse> {
    return createSsWageBoundService().put(body, writeContextFor(request))
  }
}

/** A foreign-entity or missing person is a 404 in the envelope, never a 403. */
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
    reason: undefined,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}
