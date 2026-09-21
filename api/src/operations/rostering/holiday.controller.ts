import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createHolidayCalendarSchema,
  createHolidaySchema,
  holidayConfirmationSchema,
  holidayDateImpactQuerySchema,
  listHolidayCalendarsQuerySchema,
  listHolidaysQuerySchema,
  putHolidayRecognitionSchema,
  updateHolidaySchema,
  type CreateHolidayCalendarInput,
  type CreateHolidayInput,
  type HolidayCalendarRow,
  type HolidayConfirmationInput,
  type HolidayConfirmationResponse,
  type HolidayDateImpactQuery,
  type HolidayImpact,
  type HolidayRow,
  type ListHolidayCalendarsQuery,
  type ListHolidaysQuery,
  type PutHolidayRecognitionInput,
  type UpdateHolidayInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from './calendar-support.js'
import { createHolidayService } from './index.js'

/**
 * `GET/POST /holiday-calendars` · `GET/POST/PUT /holidays` ·
 * `PUT /holidays/{id}/recognition` · `POST /holidays/{id}/archive` · `POST /holidays/{id}/unarchive` ·
 * `POST /holidays/confirm` · `POST /holidays/unconfirm` · `GET /holidays/{id}/impact` ·
 * `GET /holidays/impact?calendar_id=&dates=`
 * (phase-2 spec §4; P2-T07's own endpoint table — `spec.md` §4 lists no archive route
 * and `HolidayService` had no `archive` method before this task; PD-86; the confirmation
 * trio is A-8's, PD-482).
 *
 * Split into two controllers, one per resource, rather than one `@Controller()` with a
 * blank prefix: `/holiday-calendars` and `/holidays` are two different nouns and this
 * keeps each route list the shape every other controller in this codebase has.
 */
@Controller('holiday-calendars')
export class HolidayCalendarController {
  @RequirePermission('rostering.holiday.read')
  @Get()
  async list(
    @Query(zodBody(listHolidayCalendarsQuerySchema)) query: ListHolidayCalendarsQuery,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<HolidayCalendarRow>> {
    return await createHolidayService().calendars(requestScope(req), query)
  }

  @RequirePermission('rostering.holiday.write')
  @Post()
  async create(
    @Body(zodBody(createHolidayCalendarSchema)) body: CreateHolidayCalendarInput,
    @Req() req: HttpRequest,
  ): Promise<HolidayCalendarRow> {
    return await createHolidayService().createCalendar(body, writeContextFrom(req))
  }
}

@Controller('holidays')
export class HolidayController {
  @RequirePermission('rostering.holiday.read')
  @Get()
  async list(
    @Query(zodBody(listHolidaysQuerySchema)) query: ListHolidaysQuery,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<HolidayRow> & { warnings: unknown[] }> {
    // `HolidayService.list()` is typed `Promise<ListResult<HolidayRow>>` (`index.ts`, not
    // on this task's Change list) because that interface is the module's public surface
    // for OTHER modules to call. `PgHolidayService.list()` (`holiday.service.ts`) widens
    // its own return type to carry `warnings` too — the missing-recognition warnings
    // `gate.md` asks for on this exact envelope (case B7) — and this cast recovers that
    // extra field across the factory's interface-typed boundary; the concrete service is
    // the only implementation `createHolidayService()` ever returns.
    return (await createHolidayService().list(requestScope(req), query)) as ListResponse<HolidayRow> & {
      warnings: unknown[]
    }
  }

  /**
   * A-8's impact of changing this holiday's block — the warning before an edit, an archive
   * or an unconfirm. Declared BEFORE `GET :id` so a literal `impact` can never be mistaken
   * for an id (Nest matches declaration order).
   */
  /**
   * The impact of dates that carry no holiday yet — the new-holiday form's pre-check.
   * Declared BEFORE `GET :id` so the literal `impact` is never read as an id.
   */
  @RequirePermission('rostering.holiday.read')
  @Get('impact')
  async dateImpact(
    @Query(zodBody(holidayDateImpactQuerySchema)) query: HolidayDateImpactQuery,
    @Req() req: HttpRequest,
  ): Promise<HolidayImpact> {
    return await notFoundOn404(() => createHolidayService().dateImpact(query, requestScope(req)))
  }

  @RequirePermission('rostering.holiday.read')
  @Get(':id/impact')
  async impact(@Param('id') id: string, @Req() req: HttpRequest): Promise<HolidayImpact> {
    return await notFoundOn404(() => createHolidayService().impact(id, requestScope(req)))
  }

  /**
   * `HolidayService` has no `get(id)` — its interface (`index.ts`, fixed before this
   * task started) only exposes `list()`. This routes through it with an `id` filter
   * rather than widening the interface, which is not on this task's Change list.
   */
  @RequirePermission('rostering.holiday.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<HolidayRow> {
    return await notFoundOn404(async () => {
      const { rows } = await createHolidayService().list(
        requestScope(req),
        listHolidaysQuerySchema.parse({ id }),
      )
      const row = rows[0]
      if (!row) throw new Error(`holiday ${id} does not exist`)
      return row
    })
  }

  @RequirePermission('rostering.holiday.write')
  @Post()
  async create(
    @Body(zodBody(createHolidaySchema)) body: CreateHolidayInput,
    @Req() req: HttpRequest,
  ): Promise<HolidayRow> {
    return await createHolidayService().create(body, writeContextFrom(req))
  }

  /**
   * A-8 (PD-482). Confirmation is per BLOCK and by explicit act. Declared BEFORE the
   * `:id` routes so `confirm`/`unconfirm` are never matched as an id; both are bulk-native
   * and all-or-nothing. `rostering.holiday.write` — the existing write right, no new one.
   */
  @RequirePermission('rostering.holiday.write')
  @HttpCode(200)
  @Post('confirm')
  async confirm(
    @Body(zodBody(holidayConfirmationSchema)) body: HolidayConfirmationInput,
    @Req() req: HttpRequest,
  ): Promise<HolidayConfirmationResponse> {
    return await notFoundOn404(() => createHolidayService().confirm(body, writeContextFrom(req)))
  }

  @RequirePermission('rostering.holiday.write')
  @HttpCode(200)
  @Post('unconfirm')
  async unconfirm(
    @Body(zodBody(holidayConfirmationSchema)) body: HolidayConfirmationInput,
    @Req() req: HttpRequest,
  ): Promise<HolidayConfirmationResponse> {
    return await notFoundOn404(() => createHolidayService().unconfirm(body, writeContextFrom(req)))
  }

  @RequirePermission('rostering.holiday.write')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateHolidaySchema)) body: UpdateHolidayInput,
    @Req() req: HttpRequest,
  ): Promise<HolidayRow> {
    return await notFoundOn404(() => createHolidayService().update(id, body, writeContextFrom(req)))
  }

  @RequirePermission('rostering.holiday.set_recognition')
  @Put(':id/recognition')
  async setRecognition(
    @Param('id') id: string,
    @Body(zodBody(putHolidayRecognitionSchema)) body: PutHolidayRecognitionInput,
    @Req() req: HttpRequest,
  ): Promise<HolidayRow> {
    return await notFoundOn404(() =>
      createHolidayService().setRecognition(id, body, writeContextFrom(req)),
    )
  }

  /** PD-86: archival, never deletion (INV-10) — `gate.md` §2 requires this route explicitly. */
  @RequirePermission('rostering.holiday.write')
  @Post(':id/archive')
  async archive(@Param('id') id: string, @Req() req: HttpRequest): Promise<HolidayRow> {
    return await notFoundOn404(() => createHolidayService().archive(id, writeContextFrom(req)))
  }

  /**
   * The way back, under the SAME permission — the authority that may archive a holiday may
   * restore it (`job-title.controller.ts`' rule). Clears `archived_at`, re-converts the
   * date's pattern days, records an `activate`; 409 `HolidayInPaidPayroll` into a paid month.
   */
  @RequirePermission('rostering.holiday.write')
  @Post(':id/unarchive')
  async unarchive(@Param('id') id: string, @Req() req: HttpRequest): Promise<HolidayRow> {
    return await notFoundOn404(() => createHolidayService().unarchive(id, writeContextFrom(req)))
  }
}
