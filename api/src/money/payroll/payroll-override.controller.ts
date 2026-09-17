import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import { z } from 'zod'
import {
  DomainError,
  overridePreviewQuerySchema,
  proposeOverrideSchema,
  type OverridePreviewQuery,
  type OverridePreviewResponse,
  type ProposeOverrideInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createPayrollOverrideService } from './index.js'

/**
 * P5-T16 — the payroll override HTTP surface (spec §4, §2.18; third meeting §5.2).
 *
 * `GET /overrides/preview?subject=&applied_value=` · `POST /overrides` ·
 * `POST /overrides/{id}/approve` · `…/apply` · `…/void`.
 *
 * NOT a collision with the kernel's phase-0 controller: `kernel/audit/override.controller.ts`
 * serves `GET /overrides` (the audit list, `audit.override.read`) and nothing else. This
 * controller adds the payroll writes at the same base path; every method/path pair differs.
 *
 * The three permissions are sensitive and role-restricted (§2.18, §7.3): preview and propose
 * are the accountant's `payroll.override.propose`; approve is `payroll.override.approve` and
 * must be a DIFFERENT actor; apply/void are `payroll.override.apply`.
 *
 * TENANCY (CONVENTIONS §5, PD-191): every route addresses an entity-scoped line/slip/override
 * by id, so a foreign-entity id is the same does-not-exist a missing one is — 404 in the
 * envelope, never 403.
 */
const approveBodySchema = z.strictObject({
  reason: z.string().max(1000).optional(),
})
type ApproveBody = z.infer<typeof approveBodySchema>

const applyBodySchema = z.strictObject({
  reason: z.string().max(1000).optional(),
})
type ApplyBody = z.infer<typeof applyBodySchema>

const voidBodySchema = z.strictObject({
  reason_code_id: z.string().min(1),
  note: z.string().max(1000).nullable().optional(),
})
type VoidBody = z.infer<typeof voidBodySchema>

@Controller('overrides')
export class PayrollOverrideController {
  @RequirePermission('payroll.override.propose')
  @Get('preview')
  async preview(
    @Query(zodBody(overridePreviewQuerySchema)) query: OverridePreviewQuery,
    @Req() request: HttpRequest,
  ): Promise<OverridePreviewResponse> {
    return notFound(() => createPayrollOverrideService().preview(requestScope(request), query))
  }

  @RequirePermission('payroll.override.propose')
  @Post()
  async propose(
    @Body(zodBody(proposeOverrideSchema)) body: ProposeOverrideInput,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFound(() => createPayrollOverrideService().propose(body, writeContextFor(request)))
  }

  @RequirePermission('payroll.override.approve')
  @Post(':id/approve')
  async approve(
    @Param('id') id: string,
    @Body(zodBody(approveBodySchema)) body: ApproveBody,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFound(() =>
      createPayrollOverrideService().approve(id, { ...writeContextFor(request), reason: body.reason }),
    )
  }

  @RequirePermission('payroll.override.apply')
  @Post(':id/apply')
  async apply(
    @Param('id') id: string,
    @Body(zodBody(applyBodySchema)) body: ApplyBody,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFound(() =>
      createPayrollOverrideService().apply(id, { ...writeContextFor(request), reason: body.reason }),
    )
  }

  @RequirePermission('payroll.override.apply')
  @Post(':id/void')
  async void(
    @Param('id') id: string,
    @Body(zodBody(voidBodySchema)) body: VoidBody,
    @Req() request: HttpRequest,
  ): Promise<{ id: string }> {
    return notFound(() =>
      createPayrollOverrideService().void(id, {
        ...writeContextFor(request),
        reasonCodeId: body.reason_code_id,
      } as WriteContext),
    )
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
