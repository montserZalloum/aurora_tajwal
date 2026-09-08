import { Body, Controller, Get, Post, Query, Req, Res } from '@nestjs/common'
import {
  listPunchesQuerySchema,
  manualPairSchema,
  unresolvedPunchesQuerySchema,
  type ListPunchesQuery,
  type ManualPairInput,
  type ManualPairResult,
  type PunchListResponse,
  type UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { listPunches, manualPair, unresolvedPunches } from './punches.service.js'
import { notFoundOn404, writeContextFrom } from './import-support.js'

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
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<UnresolvedPunchListResponse> {
    // MEDIUM: hand-picking four named keys defeated `unresolvedPunchesQuerySchema`'s own
    // `strictObject` (punch.ts:534-536, "a dropped filter on a QUEUE shows work that is not
    // there and hides work that is") — an unrecognised key was silently dropped rather than
    // rejected. Parse the WHOLE raw query object instead, coercing only `page` (the schema's
    // one non-string field) so a garbled value still reaches zod as a validation failure
    // rather than a pre-mangled `NaN`.
    const withCoercedPage: Record<string, unknown> = { ...query }
    if (typeof withCoercedPage['page'] === 'string' && withCoercedPage['page'] !== '') {
      const page = Number(withCoercedPage['page'])
      if (Number.isFinite(page)) withCoercedPage['page'] = page
    }
    const parsed = unresolvedPunchesQuerySchema.parse(withCoercedPage)
    return unresolvedPunches(parsed, requestScope(request))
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
}
