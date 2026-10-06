import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import {
  listDailySheetsQuerySchema,
  dailySheetReadinessQuerySchema,
  signSheetSchema,
  unsignedSheetDaysQuerySchema,
  type UnsignedSheetDaysQuery,
  type UnsignedSheetDaysResponse,
  type DailySheetPrintView,
  type DailySheetRow,
  type ListDailySheetsQuery,
  type ListDailySheetsResponse,
  type DailySheetReadinessQuery,
  type DailySheetReadinessResponse,
  type SignSheetInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createDailySheetService } from './index.js'
import { writeContextFrom } from './sync-support.js'
import { readUnsignedSheetDays } from './unsigned-sheet-days.service.js'
import { readDailySheetReadiness } from '../../operations/attendance/index.js'
import { drainClassificationRequestsForDailySheet } from '../../operations/classification/index.js'

/**
 * `GET /api/daily-sheets`, `GET /api/daily-sheets/{id}/print`, `POST /api/daily-sheets/{id}/sign`
 * (P3-T27, PD-145/PD-322). No `GET /{id}` — nothing needs it and PD-322 does not name it.
 *
 * `createDailySheetService()` is resolved FRESH INSIDE EACH HANDLER (`sync.factories.ts`'s
 * own seam), never at construction time.
 *
 * THE LIST AND THE PRINT share ONE guard: `attendance.attendance_record.manage` (T-2/T-3/
 * T-10) OR `attendance.signed_sheet.read` (T-9) — `permission.guard.ts`'s OR-at-the-door.
 * THE SIGN is guarded by `attendance.attendance_record.manage` ALONE: a `signed_sheet.read`
 * session may read and print but never sign (PD-322).
 */
@Controller('daily-sheets')
export class DailySheetsController {
  @RequirePermission('attendance.attendance_record.manage', 'attendance.signed_sheet.read')
  @Get('readiness')
  async readiness(
    @Query(zodBody(dailySheetReadinessQuerySchema)) query: DailySheetReadinessQuery,
    @Req() req: HttpRequest,
  ): Promise<DailySheetReadinessResponse> {
    const scope = requestScope(req)
    // Validate the caller's department scope before the readiness endpoint causes
    // classification work to run. The second read returns the refreshed result.
    await readDailySheetReadiness(scope, query)
    await drainClassificationRequestsForDailySheet({
      legalEntityId: scope.principal.legalEntityId,
      departmentId: query.department_id,
      date: query.date,
    })
    return readDailySheetReadiness(scope, query)
  }

  @RequirePermission('attendance.attendance_record.manage')
  @Get('unsigned-days')
  async unsignedDays(
    @Query(zodBody(unsignedSheetDaysQuerySchema)) query: UnsignedSheetDaysQuery,
    @Req() req: HttpRequest,
  ): Promise<UnsignedSheetDaysResponse> {
    return readUnsignedSheetDays(requestScope(req), query)
  }

  @RequirePermission('attendance.attendance_record.manage', 'attendance.signed_sheet.read')
  @Get()
  async list(
    @Query(zodBody(listDailySheetsQuerySchema)) query: ListDailySheetsQuery,
    @Req() req: HttpRequest,
  ): Promise<ListDailySheetsResponse> {
    return await createDailySheetService().list(requestScope(req), query)
  }

  @RequirePermission('attendance.attendance_record.manage', 'attendance.signed_sheet.read')
  @Get(':id/print')
  async print(@Param('id') id: string, @Req() req: HttpRequest): Promise<DailySheetPrintView> {
    return await createDailySheetService().print(id, requestScope(req))
  }

  @RequirePermission('attendance.attendance_record.manage')
  @HttpCode(200)
  @Post(':id/sign')
  async sign(
    @Param('id') id: string,
    @Body(zodBody(signSheetSchema)) body: SignSheetInput,
    @Req() req: HttpRequest,
  ): Promise<DailySheetRow> {
    return await createDailySheetService().sign(id, body, writeContextFrom(req), requestScope(req))
  }
}
