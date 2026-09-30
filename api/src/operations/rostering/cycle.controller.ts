import { Body, Controller, Get, Param, Post, Put, Query, Req, Res } from '@nestjs/common'
import {
  createCycleSchema,
  generateSchema,
  listCyclesQuerySchema,
  updateCycleSchema,
  type CreateCycleInput,
  type CycleRow,
  type GenerateInput,
  type GenerateSummary,
  type GeneratedCyclePattern,
  type ListCyclesQuery,
  type UpdateCycleInput,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import type { ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from './generator-support.js'
import { createCycleService } from './index.js'

/**
 * `GET/POST/PUT /cycles[/{id}]` · `POST /cycles/{id}/generate` (spec §4, PD-77: this
 * controller binds to `generateSchema` — `pattern_codes` required, `period_kind:
 * 'date_range'` accepted — not to §4's prose, which names neither).
 *
 * `generate` RETURNS ITS SUMMARY (CONVENTIONS §4: no bulk change without a preview) —
 * the per-pattern, per-month المطلوب R-2's dialog shows before it closes, and whether the
 * call changed anything at all (`unchanged`), which is what lets a re-run of the same
 * request read as "already there" instead of "generated again".
 */
@Controller('cycles')
export class CycleController {
  @RequirePermission('rostering.cycle.read')
  @Get()
  async list(@Query(zodBody(listCyclesQuerySchema)) query: ListCyclesQuery, @Req() req: HttpRequest): Promise<ListResponse<CycleRow>> {
    return createCycleService().list(requestScope(req), query)
  }

  @RequirePermission('rostering.cycle.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<CycleRow> {
    return await notFoundOn404(() => createCycleService().get(id, requestScope(req)))
  }

  /** PD-628: R-2's «generated» state — the cycle's live generated snapshots, their range and time. */
  @RequirePermission('rostering.cycle.read')
  @Get(':id/generated-patterns')
  async generatedPatterns(@Param('id') id: string, @Req() req: HttpRequest): Promise<GeneratedCyclePattern[]> {
    return await notFoundOn404(() => createCycleService().generatedPatterns(id, requestScope(req)))
  }

  @RequirePermission('rostering.cycle.write')
  @Post()
  async create(
    @Body(zodBody(createCycleSchema)) body: CreateCycleInput,
    @Req() req: HttpRequest,
  ): Promise<CycleRow> {
    return createCycleService().create(body, writeContextFrom(req))
  }

  @RequirePermission('rostering.cycle.write')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateCycleSchema)) body: UpdateCycleInput,
    @Req() req: HttpRequest,
  ): Promise<CycleRow> {
    return await notFoundOn404(() => createCycleService().update(id, body, writeContextFrom(req)))
  }

  /**
   * `201` when the call created or changed something, `200` when it found the plan
   * already there (`generate-idempotent.spec.ts`: "`201 Created` is a claim that
   * something was created, and this call created nothing"). Nest's route metadata can
   * only pick ONE status for a POST, so the status is set at runtime from the summary's
   * own `unchanged` flag rather than declared with `@HttpCode()`.
   */
  @RequirePermission('rostering.cycle.generate')
  @Post(':id/generate')
  async generate(
    @Param('id') id: string,
    @Body(zodBody(generateSchema)) body: GenerateInput,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<GenerateSummary> {
    const summary = await notFoundOn404(() => createCycleService().generate(id, body, writeContextFrom(req)))
    response.status(summary.unchanged ? 200 : 201)
    return summary
  }
}
