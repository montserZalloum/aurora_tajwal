import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common'
import {
  listPunchesQuerySchema,
  manualPairSchema,
  replacePunchPairSchema,
  resolveSegmentConflictSchema,
  unresolvedPunchesQuerySchema,
  type ListPunchesQuery,
  type ManualPairInput,
  type ManualPairResult,
  type PunchListResponse,
  type ReplacePunchPairInput,
  type ResolveSegmentConflictInput,
  type UnresolvedPunchesQuery,
  type UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { listPunches, manualPair, unresolvedPunches } from './punches.service.js'
import { notFoundOn404, writeContextFrom } from './import-support.js'
import {
  replacePunchPair,
  resolveSegmentConflict,
  type ReplacePunchPairResult,
  type SegmentConflictResolutionResult,
} from '../segments/conflict-resolution.service.js'

/**
 * `/api/punches` — `GET /unresolved`, `POST /pair` and `GET /` (`punch.ts:470-515, :527-563,
 * :806-869`). `attendance.punch.manage` (`authz/matrix.ts:1265-1269`): "the punch inspector:
 * raw punches for a person-day and the pairing decisions over them" — the same code all
 * three routes carry below (PD-316). `GET /` is declared LAST for readability only — Express
 * matches by segment count, so there is no shadowing between `/unresolved` and `/`.
 */
@Controller('punches')
export class PunchesController {
  @RequirePermission('attendance.punch.manage')
  @Get('unresolved')
  async unresolved(
    @Query(zodBody(unresolvedPunchesQuerySchema)) query: UnresolvedPunchesQuery,
    @Req() request: HttpRequest,
  ): Promise<UnresolvedPunchListResponse> {
    return unresolvedPunches(query, requestScope(request))
  }

  /** `c6:613` pins 200, not Nest's own POST default of 201: a repair over two EXISTING
   *  punches is not the creation of a new one, and `punch_pair`'s own row is not the only
   *  thing this answers with (`cleaning_action`, `resolved_review_item_id` ride along). */
  @RequirePermission('attendance.punch.manage')
  @Post('pair')
  async pair(
    @Body(zodBody(manualPairSchema)) body: ManualPairInput,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<ManualPairResult> {
    try {
      const result = await manualPair(body, writeContextFrom(request), requestScope(request))
      response.status(200)
      return result
    } catch (error) {
      // MUST-FIX (CONVENTIONS §4): a punch outside the caller's legal-entity scope is now
      // refused by `findPunchById`'s own scoped query with the same "does not exist" message
      // a genuinely missing id gets — a 404, never a cross-tenant write.
      notFoundOn404(error)
    }
  }

  /** `GET /punches?person=&date=&include_cleaned=` (PD-319) — T-6's whole read: a person's
   *  day, the punches and the pairs they did or did not become. */
  @RequirePermission('attendance.punch.manage')
  @Get()
  async day(
    @Query(zodBody(listPunchesQuerySchema)) query: ListPunchesQuery,
    @Req() request: HttpRequest,
  ): Promise<PunchListResponse> {
    return listPunches(query, requestScope(request))
  }

  /**
   * `POST /punches/conflicts/{item_id}/resolve` — PD-673 §15.3, the three audited acts.
   *
   * `attendance.punch.manage` IS THE PERMISSION, deliberately the same one the repair uses:
   * §15.3 makes the conflict screen «reachable from T-7, T-1, T-4» and every one of those is
   * the punch inspector. A separate `segment_conflict.resolve` permission would be a second
   * answer to «may this supervisor settle a conflict», and the two would eventually disagree
   * about who is allowed to move money — which is the same reason T-6's repair and this act
   * share one code.
   *
   * `@HttpCode(200)`: a resolution settles an item that already exists, exactly like the
   * repair over two existing punches, and `idempotency.interceptor.ts:30-40` replays a
   * `@Post()`'s 201 on every retry, so the wrong default would be persisted as the
   * idempotent answer.
   */
  @RequirePermission('attendance.punch.manage')
  @HttpCode(200)
  @Post('conflicts/:item_id/resolve')
  async resolveConflict(
    @Param('item_id') itemId: string,
    @Body(zodBody(resolveSegmentConflictSchema)) body: ResolveSegmentConflictInput,
    @Req() request: HttpRequest,
  ): Promise<SegmentConflictResolutionResult> {
    // `import-support`'s `notFoundOn404` TRANSFORMS a caught error — it is not the
    // `grid-support` thunk wrapper, so the call is `.catch(notFoundOn404)` and not
    // `notFoundOn404(() => …)`. Passing the thunk made the helper re-throw the function
    // itself, which is why every one of these routes answered 500 with a function's source
    // in `message_en`.
    return await resolveSegmentConflict(
      itemId, body, writeContextFrom(request), requestScope(request),
    ).catch(notFoundOn404)
  }

  /**
   * `POST /punches/pairs/{id}/replace` — PD-673 §14 rev 5, the T-6 act that supersedes a
   * WRONG AUTOMATIC pair. R7 amended PD-256/618/619 so T-1's from-to may no longer do this
   * («superseding device evidence is a T-6 act only»), which leaves this route as the one
   * place a supervisor can correct what pairing produced — PD-622's case.
   *
   * `notFoundOn404` for the same reason as the repair: the service's scoped "… does not
   * exist" must not become a cross-tenant 403/500.
   */
  @RequirePermission('attendance.punch.manage')
  @HttpCode(200)
  @Post('pairs/:id/replace')
  async replacePair(
    @Param('id') id: string,
    @Body(zodBody(replacePunchPairSchema)) body: ReplacePunchPairInput,
    @Req() request: HttpRequest,
  ): Promise<ReplacePunchPairResult> {
    return await replacePunchPair(
      id, body, writeContextFrom(request), requestScope(request),
    ).catch(notFoundOn404)
  }
}
