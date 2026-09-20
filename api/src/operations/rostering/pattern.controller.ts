import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createPatternSchema,
  listPatternDuplicatesQuerySchema,
  markDuplicateSchema,
  putPatternDaysSchema,
  updatePatternSchema,
  type CreatePatternInput,
  type DuplicateCandidate,
  type MarkDuplicateInput,
  type ListPatternDuplicatesQuery,
  type PatternDayRow,
  type PatternRow,
  type PutPatternDaysInput,
  type UpdatePatternInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createPatternService } from './index.js'
import type { ListResult } from './index.js'
import { notFoundOn404, parseListPatternsQuery, writeContextFrom } from './pattern-support.js'

type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

/**
 * `GET/POST/PUT /patterns` · `GET/PUT /patterns/{id}/days` · `GET /patterns/duplicates` ·
 * `POST /patterns/{id}/mark-duplicate-of/{other}` (spec §4, §2.7; BR-14; FR-ROS-9).
 *
 * ROUTE ORDER MATTERS: `duplicates` is declared before `:id`, or Nest matches "duplicates"
 * as an id and every request for the finder 404s against a pattern that does not exist.
 *
 * `POST /patterns/{id}/slices` is P2-T04's route, in its own module — not declared here.
 */
@Controller('patterns')
export class PatternController {
  @RequirePermission('rostering.pattern.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() req: HttpRequest,
  ): Promise<ListResult<PatternRow>> {
    const parsed = parseListPatternsQuery(query)
    return await createPatternService().list(requestScope(req), parsed)
  }

  @RequirePermission('rostering.pattern.read')
  @Get('duplicates')
  async duplicates(
    @Query(zodBody(listPatternDuplicatesQuerySchema)) query: ListPatternDuplicatesQuery,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<DuplicateCandidate>> {
    const rows = await createPatternService().duplicates(requestScope(req), query)
    const page = pageOf(query)
    return { rows: rows.slice(page.offset, page.offset + page.limit), total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('rostering.pattern.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<PatternRow> {
    return await notFoundOn404(() => createPatternService().get(id, requestScope(req)))
  }

  @RequirePermission('rostering.pattern.read')
  @Get(':id/days')
  async days(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<PatternDayRow>> {
    const rows = await notFoundOn404(() =>
      createPatternService().days(id, requestScope(req), { from: query['from'], to: query['to'] }),
    )
    return { rows, total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('rostering.pattern.write')
  @Post()
  async create(
    @Body(zodBody(createPatternSchema)) body: CreatePatternInput,
    @Req() req: HttpRequest,
  ): Promise<PatternRow> {
    return await createPatternService().create(body, writeContextFrom(req))
  }

  @RequirePermission('rostering.pattern.write')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updatePatternSchema)) body: UpdatePatternInput,
    @Req() req: HttpRequest,
  ): Promise<PatternRow> {
    return await notFoundOn404(() => createPatternService().update(id, body, writeContextFrom(req)))
  }

  /** Authored patterns only — a generated pattern's days are `409 GeneratedPattern`. */
  @RequirePermission('rostering.pattern.write')
  @Put(':id/days')
  async putDays(
    @Param('id') id: string,
    @Body(zodBody(putPatternDaysSchema)) body: PutPatternDaysInput,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<PatternDayRow>> {
    const rows = await notFoundOn404(() =>
      createPatternService().putDays(id, body, writeContextFrom(req)),
    )
    return { rows, total_row_count: rows.length, totals: {} }
  }

  /** FR-ROS-9: sets `dedup_of_pattern_id` and changes no assignment. Never a merge. */
  @RequirePermission('rostering.pattern.mark_duplicate')
  @HttpCode(200)
  @Post(':id/mark-duplicate-of/:other')
  async markDuplicateOf(
    @Param('id') id: string,
    @Param('other') other: string,
    @Body(zodBody(markDuplicateSchema)) body: MarkDuplicateInput,
    @Req() req: HttpRequest,
  ): Promise<PatternRow> {
    return await notFoundOn404(() =>
      createPatternService().markDuplicateOf(id, other, writeContextFrom(req, body.reason ?? undefined)),
    )
  }
}
