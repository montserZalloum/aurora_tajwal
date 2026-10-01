import { Controller, Get, Param, Query, Req } from '@nestjs/common'
import {
  gridQuerySchema,
  personMonthQuerySchema,
  attendanceCorrectionReasonsResponseSchema,
  type AttendanceCorrectionReasonsResponse,
  type GridQuery,
  type GridResponse,
  type AttendanceRecordDetailResponse,
  type PersonMonthQuery,
  type PersonMonthResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createGridService } from '../index.js'
import { notFoundOn404 } from './grid-support.js'
import { readAttendanceRecordDetail } from './record-detail.service.js'
import { readAttendanceCorrectionReasons } from './correction-reasons.service.js'

/**
 * `/api/attendance/grid` · `/api/attendance/person-month` (spec §2.12, §4; P3-T11a).
 *
 * ONLY the two GETs — the pattern the other two grid lanes copy: three controller files
 * under `grid/`, this one carrying nothing else (T11b's `manual-entry.controller.ts`,
 * T11c's `paste.controller.ts`). All three register in `attendance-grid.module.ts`'s own
 * `controllers` array; none of them here yet but this one.
 *
 * NEITHER ROUTE IS BY-ID (`§2.5 A`'s tenancy probe is owed for by-id routes, and this
 * lane owes neither): `department` and `person` are query filters, scoped through
 * `grid-support.ts`'s `scopedByLegalEntity` in every SQL read. A department outside the
 * caller's legal entity answers like a department that does not exist — an EMPTY grid
 * (a list read, never a 404); a person outside it answers like a person that does not
 * exist — a 404 through `notFoundOn404`, because person-month addresses ONE person, not a
 * filtered list. Neither ever answers 403.
 *
 * BOTH routes take `@Query(zodBody(schema))` DIRECTLY on the whole raw query object — never
 * a hand-built literal of named keys. `gridQuerySchema`/`personMonthQuerySchema` are
 * `z.strictObject` (`grid.ts:90`, `record.ts:913-916`) precisely so an unknown key (a
 * camelCase typo, a stale client) 422s instead of being silently dropped; reconstructing the
 * input from three named fields makes that rejection UNREACHABLE, which is worse than not
 * validating at all — a supervisor who mistypes `?exceptionsOnly=true` would otherwise see
 * 200 and the full unfiltered grid and believe he is looking at exceptions. `exceptions_only`
 * needs no separate boolean-query-string handling here: `gridQuerySchema`'s own preprocessor
 * (`grid.ts:100-103`) coerces `"true"`/`"1"`/`"false"`/`"0"` and rejects anything else, so the
 * `boolParam` house pattern other GET routes use is not needed on this one.
 *
 * A fresh `createGridService()` per handler, never resolved at construction — sibling
 * lanes land sibling factories in this same module concurrently, and `createTestApp()`
 * compiles the whole `AppModule` for every HTTP spec in the repository
 * (`queue.controller.ts`'s own reason).
 */
@Controller('attendance')
export class GridController {
  @RequirePermission('attendance.attendance_record.manage', 'attendance.adjustment.create', 'workflow.approval.read')
  @Get('correction-reasons')
  async correctionReasons(@Req() request: HttpRequest): Promise<AttendanceCorrectionReasonsResponse> {
    return attendanceCorrectionReasonsResponseSchema.parse(
      await readAttendanceCorrectionReasons(requestScope(request).principal.legalEntityId),
    )
  }

  @RequirePermission('attendance.attendance_record.read')
  @Get('grid')
  async grid(
    @Query(zodBody(gridQuerySchema)) query: GridQuery,
    @Req() request: HttpRequest,
  ): Promise<GridResponse> {
    return await createGridService().grid(requestScope(request), query)
  }

  @RequirePermission('attendance.attendance_record.read')
  @Get('person-month')
  async personMonth(
    @Query(zodBody(personMonthQuerySchema)) query: PersonMonthQuery,
    @Req() request: HttpRequest,
  ): Promise<PersonMonthResponse> {
    return await notFoundOn404(() => createGridService().personMonth(requestScope(request), query))
  }

  /** PD-620: a scoped, unaudited ledger read for T-8. Literal GET routes above are
   * registered first, so their path names cannot be mistaken for a record id. */
  @RequirePermission('attendance.attendance_record.read', 'attendance.adjustment.create')
  @Get(':id')
  async recordDetail(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<AttendanceRecordDetailResponse> {
    return await notFoundOn404(() => readAttendanceRecordDetail(id, requestScope(request)))
  }
}
