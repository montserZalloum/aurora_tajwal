import { Controller, Get, NotFoundException, Query, Req } from '@nestjs/common'
import {
  mismatchQuerySchema,
  rosterVsActualQuerySchema,
  type MismatchQuery,
  type MismatchResponse,
  type RosterVsActualQuery,
  type RosterVsActualResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createGridService } from '../index.js'
import { ComparisonSubjectNotFound } from './comparison.service.js'

/**
 * `/api/attendance/mismatch` · `/api/attendance/roster-vs-actual` (spec §2.17, §4:458-459;
 * P3-T30, PD-214's deferral closed). The third controller file under `grid/`, on
 * `grid.controller.ts`'s own pattern: it carries the two comparison GETs and nothing else.
 *
 * NEITHER ROUTE IS BY-ID, so the tenancy shapes are `grid.controller.ts`'s two, verbatim:
 * every filter on `mismatch` is a query predicate on a LIST, so a department, site, person
 * or contract outside the caller's legal entity answers like one that does not exist — an
 * EMPTY 200, never 403, never 404, never a foreign row (PD-223; every read scoped through
 * `grid-support.ts`'s `scopedByLegalEntity`). `roster-vs-actual`'s `?department=` is the
 * same list filter — but its `?person=` addresses ONE subject, `person-month`'s case, so
 * an unknown or foreign person is a 404 in the envelope, never 403. The 404 translation is
 * deliberately NARROW (review B): the service throws the dedicated
 * `ComparisonSubjectNotFound` for exactly that case and the handler below catches THAT
 * class and only that class — never `grid-support.ts`'s `notFoundOn404`, whose
 * «… does not exist» message-match would also swallow a Postgres schema fault (a mistyped
 * column) and answer it as a 404 with the SQL text in `message_en`. The exception raised
 * is the same `NotFoundException` `notFoundOn404` raises, so the envelope's `code` stays
 * `NotFoundException` (`error-envelope.filter.ts:53`'s constructor-name rule).
 *
 * BOTH routes are behind `attendance.roster_mismatch.read` (PD-293; `screens.ts:113-114`):
 * T-14 is T-13's subject read at day granularity, and the matrix already grants the code
 * (`matrix.ts:292`), so no new code is invented for one comparison view.
 *
 * BOTH take `@Query(zodBody(schema))` DIRECTLY on the whole raw query object — the
 * `strictObject` pair is what makes `?scope=` (the retired §4 key, PD-159) and any
 * camelCase typo a 422 instead of a silently widened filter. The URL-string coercion is
 * the SCHEMA's own precondition (PD-294): `tolerance_seconds`, `mismatch_only` and
 * `deviations_only` carry the `z.preprocess` PD-294 owed, so `'150000'`/`'true'` parse and
 * `'abc'`/`'maybe'` 422; no `boolParam`/int-parse here, exactly as `grid.controller.ts`'s
 * header records for `exceptions_only`.
 *
 * A fresh `createGridService()` per handler, never resolved at construction — sibling
 * lanes land sibling factories in this same module concurrently, and `createTestApp()`
 * compiles the whole `AppModule` for every HTTP spec in the repository
 * (`queue.controller.ts`'s own reason). Both routes are PURE READS (PD-312): a slider
 * dragged to «what would 6 h have found» must not raise a queue item, and none is raised
 * — the detector is P3-T33's.
 */
@Controller('attendance')
export class ComparisonController {
  @RequirePermission('attendance.roster_mismatch.read')
  @Get('mismatch')
  async mismatch(
    @Query(zodBody(mismatchQuerySchema)) query: MismatchQuery,
    @Req() request: HttpRequest,
  ): Promise<MismatchResponse> {
    return await createGridService().mismatch(requestScope(request), query)
  }

  @RequirePermission('attendance.roster_mismatch.read')
  @Get('roster-vs-actual')
  async rosterVsActual(
    @Query(zodBody(rosterVsActualQuerySchema)) query: RosterVsActualQuery,
    @Req() request: HttpRequest,
  ): Promise<RosterVsActualResponse> {
    try {
      return await createGridService().rosterVsActual(requestScope(request), query)
    } catch (error) {
      // The header says why this is a class match, not `notFoundOn404`'s message match.
      if (error instanceof ComparisonSubjectNotFound) throw new NotFoundException(error.message)
      throw error
    }
  }
}
