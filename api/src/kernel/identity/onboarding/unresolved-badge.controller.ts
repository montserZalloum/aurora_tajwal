import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common'
import {
  dismissBadgeSightingSchema,
  mapBadgeSightingSchema,
  markForeignBadgeSightingSchema,
  unresolvedBadgeListQuerySchema,
  type DismissBadgeSightingInput,
  type MapBadgeSightingInput,
  type MapBadgeSightingResult,
  type MarkForeignBadgeSightingInput,
  type UnresolvedBadgeSighting,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import type { ListResponse } from '../../../platform/http/pagination.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createUnresolvedBadgeService } from './index.js'
import { notFound } from './onboarding.http.js'

/**
 * `/api/identity/unresolved-badges` — E-4 (spec §4).
 *
 * There is no `POST` that CREATES a sighting, and that absence is the design: phase 3's
 * importer writes these rows from quarantined punches, and a badge is never turned into a
 * person by a machine (requirements §7-13). The three routes below are the human actions.
 *
 * All three write actions are guarded by `identity.unresolved_badge.map` because the
 * authorisation matrix has exactly two codes for this entity — `read` and `map` — and
 * `mark-foreign` and `dismiss` are writes that cannot be authorised by a read. That gives
 * dismissal the same grant mapping has (`hr` and `data_entry`); a narrower code for
 * ending the evidence would need its own matrix row, which belongs to whoever owns
 * `api/test/authz/matrix.ts`. Recorded in the P1-T10a handover.
 */
@Controller('identity/unresolved-badges')
export class UnresolvedBadgeController {
  /** E-4 sorts the queue by `punch_count`; `total_row_count` spans the set (INV-9). */
  @RequirePermission('identity.unresolved_badge.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<UnresolvedBadgeSighting>> {
    const parsed = zodBody(unresolvedBadgeListQuerySchema).transform(query, { type: 'query' })
    const result = await createUnresolvedBadgeService().list(parsed)
    return { rows: result.rows, total_row_count: result.total_row_count, totals: {} }
  }

  /**
   * Creates a `person_identifier` scoped to the sighting's site by default, or to its device
   * when the operator chooses an exception. The human chooses `valid_from` — not
   * `first_seen_at`, because a badge handed over last Tuesday must not silently claim the
   * punches of the man who carried it before. Once it commits, covered punches are
   * re-resolved (`reprocess` on the answer).
   */
  @RequirePermission('identity.unresolved_badge.map')
  @Post(':id/map')
  async map(
    @Param('id') id: string,
    @Body(zodBody(mapBadgeSightingSchema)) body: MapBadgeSightingInput,
    @Req() request: HttpRequest,
  ): Promise<MapBadgeSightingResult> {
    try {
      const principal = requestScope(request).principal
      return await createUnresolvedBadgeService().map(id, body, {
        actorId: principal.userAccountId,
        actorRole: principal.roles[0] ?? '',
        realm: principal.realm,
        requestId: request.requestId,
        ip: request.ip,
      })
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * Another company's badge, seen on our device. The row STAYS rather than being
   * dismissed: the same badge will be back tomorrow, and the count of how often is what
   * gets a device moved.
   */
  @RequirePermission('identity.unresolved_badge.map')
  @Post(':id/mark-foreign')
  async markForeign(
    @Param('id') id: string,
    @Body(zodBody(markForeignBadgeSightingSchema)) body: MarkForeignBadgeSightingInput,
    @Req() request: HttpRequest,
  ): Promise<UnresolvedBadgeSighting> {
    try {
      return await createUnresolvedBadgeService().markForeign(
        id,
        body,
        requestScope(request).principal.userAccountId,
      )
    } catch (error) {
      notFound(error)
    }
  }

  /** The one action that ENDS the evidence, so 422 `ReasonRequired` without one (PD-44). */
  @RequirePermission('identity.unresolved_badge.map')
  @Post(':id/dismiss')
  async dismiss(
    @Param('id') id: string,
    @Body(zodBody(dismissBadgeSightingSchema)) body: DismissBadgeSightingInput,
    @Req() request: HttpRequest,
  ): Promise<UnresolvedBadgeSighting> {
    try {
      return await createUnresolvedBadgeService().dismiss(
        id,
        body,
        requestScope(request).principal.userAccountId,
      )
    } catch (error) {
      notFound(error)
    }
  }
}
