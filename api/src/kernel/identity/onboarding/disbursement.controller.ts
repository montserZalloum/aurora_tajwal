import { Body, Controller, Get, NotFoundException, Param, Put, Query, Req } from '@nestjs/common'
import {
  disbursementHistoryQuerySchema,
  upsertDisbursementProfileSchema,
  type UpsertDisbursementProfileInput,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../../platform/http/pagination.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { project } from '../../iam/index.js'
import { readScopedPersonRowOrThrow } from '../person.repository.js'
import { createDisbursementService } from './index.js'
import { notFound } from './onboarding.http.js'

/**
 * `GET|PUT /api/persons/{id}/disbursement` (spec §4, `FR-EMP-9`).
 *
 * Two things happen here that cannot happen in the service, because `DisbursementService`
 * takes a person and a date and no `ScopeContext` (`./index.ts` fixes that signature so
 * phase 5's payment instruction can read a profile with a settlement date and nothing
 * else):
 *
 *   **The §2.7 scope predicate**, applied by reading the person through the same scoped
 *   reader `GET /persons/{id}` uses. A write is refused for exactly the rows a read is.
 *
 *   **Field projection.** `person_disbursement_profile.iban` and `.wallet_phone` are
 *   sensitive: visible to `hr`, `payroll_accountant` and `super_admin`, masked for the
 *   supervisory roles, hidden from an external rep. Masking is a SERVER concern — the UI
 *   reflects it and never implements it — so nothing leaves this handler unprojected.
 */
const ENTITY = 'person_disbursement_profile'

@Controller('persons')
export class DisbursementController {
  /**
   * The profile live on `as_of` (default today) — the shape phase 5 reads with the
   * settlement date. A person with no profile is `null` and not a 404: a man mobilized
   * this morning has no channel yet, and that is a real state.
   */
  @RequirePermission('identity.disbursement.read')
  @Get(':id/disbursement')
  async get(
    @Param('id') personId: string,
    @Query('as_of') asOf: string | undefined,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown> | null> {
    const ctx = requestScope(request)
    try {
      await readScopedPersonRowOrThrow(appPool(), personId, ctx)
      const profile = await createDisbursementService().get(personId, asOf ?? ctx.asOf)
      return profile ? project(ENTITY, profile, ctx) : null
    } catch (error) {
      notFound(error)
    }
  }

  /** Every version, newest first: E-2's disbursement tab shows the change as history. */
  @RequirePermission('identity.disbursement.read')
  @Get(':id/disbursement/history')
  async history(
    @Param('id') personId: string,
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<Record<string, unknown>>> {
    const ctx = requestScope(request)
    try {
      await readScopedPersonRowOrThrow(appPool(), personId, ctx)
      const parsed = zodBody(disbursementHistoryQuerySchema).transform(query, { type: 'query' })
      const result = await createDisbursementService().historyPage(personId, pageOf(parsed))
      return {
        rows: result.rows.map((row) => project(ENTITY, row, ctx)),
        total_row_count: result.total_row_count,
        totals: result.totals,
      }
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * A SUCCESSOR from `valid_from`, closing the predecessor at that same date so
   * `[from, to)` leaves zero overlapping days and zero gap. There is no `valid_to` on the
   * payload: an operator who could set one could also leave a gap, and a gap is a
   * settlement with no payment channel.
   */
  @RequirePermission('identity.disbursement.update')
  @Put(':id/disbursement')
  async upsert(
    @Param('id') personId: string,
    @Body(zodBody(upsertDisbursementProfileSchema)) body: UpsertDisbursementProfileInput,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    const ctx = requestScope(request)
    try {
      await readScopedPersonRowOrThrow(appPool(), personId, ctx)
    } catch (error) {
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
    const profile = await createDisbursementService().upsert(
      personId,
      body,
      ctx.principal.userAccountId,
    )
    return project(ENTITY, profile, ctx)
  }
}
