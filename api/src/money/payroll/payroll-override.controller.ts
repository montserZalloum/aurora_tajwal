import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  approveOverrideSchema,
  applyOverrideSchema,
  DomainError,
  overrideListQuerySchema,
  overridePreviewQuerySchema,
  proposeOverrideSchema,
  voidOverrideSchema,
  type ApproveOverrideInput,
  type ApplyOverrideInput,
  type OverrideListQuery,
  type OverrideListResponse,
  type OverridePreviewQuery,
  type OverridePreviewResponse,
  type ProposeOverrideInput,
  type VoidOverrideInput,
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
 * `GET /overrides?subject=&status=` (PD-425) · `GET /overrides/preview?subject=&applied_value=` ·
 * `POST /overrides` · `POST /overrides/{id}/approve` · `…/apply` · `…/void`.
 *
 * The kernel's phase-0 controller (`kernel/audit/override.controller.ts`) answers the audit
 * read at `GET /overrides/audit` (`audit.override.read`), so this controller owns the base
 * `GET /overrides` — PD-425's scoped line list — with no method/path collision.
 *
 * The three permissions are sensitive and role-restricted (§2.18, §7.3): preview and propose
 * are the accountant's `payroll.override.propose`; approve is `payroll.override.approve` and
 * must be a DIFFERENT actor; apply/void are `payroll.override.apply`; the list read is
 * `payroll.override.read`.
 *
 * TENANCY (CONVENTIONS §5, PD-191): every route addresses an entity-scoped line/slip/override
 * by id, so a foreign-entity id is the same does-not-exist a missing one is — 404 in the
 * envelope, never 403. The list is scoped, so a foreign entity's rows are simply absent.
 */
@Controller('overrides')
export class PayrollOverrideController {
  /** PD-425 — the scoped line-override list: `{rows, total_row_count, totals}` (PD-94). */
  @RequirePermission('payroll.override.read')
  @Get()
  async list(
    @Query(zodBody(overrideListQuerySchema)) query: OverrideListQuery,
    @Req() request: HttpRequest,
  ): Promise<OverrideListResponse> {
    return createPayrollOverrideService().list(requestScope(request), query)
  }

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
    @Body(zodBody(approveOverrideSchema)) body: ApproveOverrideInput,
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
    @Body(zodBody(applyOverrideSchema)) body: ApplyOverrideInput,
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
    @Body(zodBody(voidOverrideSchema)) body: VoidOverrideInput,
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
