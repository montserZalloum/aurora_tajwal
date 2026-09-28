import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createReportTemplateRequestSchema,
  reportPreviewRequestSchema,
  retireReportTemplateRequestSchema,
  type ReportTemplateRow,
  type ReportTemplatesResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { REPORTING_SERVICES, type ReportingServices } from './reporting.providers.js'

@Controller('report-templates')
export class ReportTemplatesController {
  constructor(@Inject(REPORTING_SERVICES) private readonly services: ReportingServices) {}

  @RequirePermission('reporting.report_definition.manage', 'reporting.report.run')
  @Get()
  async list(
    @Query() query: Record<string, string | string[] | undefined>,
    @Req() request: HttpRequest,
  ): Promise<ReportTemplatesResponse> {
    const { rows } = await this.services.templates.list(requestScope(request))
    const one = (key: string): string | undefined => {
      const value = query[key]
      return Array.isArray(value) ? value[0] : value
    }
    const kind = one('kind')
    const status = one('status')
    const reviewState = one('review_state')
    const filtered = rows.filter((row) =>
      (kind === undefined || row.kind === kind)
      && (status === undefined || row.status === status)
      && (reviewState === undefined || row.review_state === reviewState))
    return { rows: filtered, total_row_count: filtered.length }
  }

  @RequirePermission('reporting.report_definition.manage', 'reporting.report.run')
  @Get(':id')
  get(@Param('id') id: string, @Req() request: HttpRequest): Promise<ReportTemplateRow> {
    return this.services.templates.get(id, requestScope(request))
  }

  @RequirePermission('reporting.report_definition.manage')
  @Post()
  create(
    @Body(zodBody(createReportTemplateRequestSchema)) body: ReturnType<typeof createReportTemplateRequestSchema.parse>,
    @Req() request: HttpRequest,
  ): Promise<ReportTemplateRow> {
    return this.services.templates.create(body, requestScope(request))
  }

  @RequirePermission('reporting.report_definition.manage')
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body(zodBody(createReportTemplateRequestSchema)) body: ReturnType<typeof createReportTemplateRequestSchema.parse>,
    @Req() request: HttpRequest,
  ): Promise<ReportTemplateRow> {
    return this.services.templates.update(id, body, requestScope(request))
  }

  @RequirePermission('reporting.report_definition.manage')
  @Post(':id/publish')
  publish(@Param('id') id: string, @Req() request: HttpRequest): Promise<ReportTemplateRow> {
    return this.services.templates.publish(id, requestScope(request))
  }

  @RequirePermission('reporting.report_definition.manage')
  @Post(':id/fork')
  fork(@Param('id') id: string, @Req() request: HttpRequest): Promise<ReportTemplateRow> {
    return this.services.templates.fork(id, requestScope(request))
  }

  @RequirePermission('reporting.report_definition.manage')
  @Post(':id/retire')
  retire(
    @Param('id') id: string,
    @Body(zodBody(retireReportTemplateRequestSchema)) body: ReturnType<typeof retireReportTemplateRequestSchema.parse>,
    @Req() request: HttpRequest,
  ): Promise<ReportTemplateRow> {
    return this.services.templates.retire(id, body, requestScope(request))
  }

  @RequirePermission('reporting.report_definition.manage', 'reporting.report.run')
  @HttpCode(200)
  @Post('preview')
  async preview(
    @Body(zodBody(reportPreviewRequestSchema)) body: ReturnType<typeof reportPreviewRequestSchema.parse>,
    @Req() request: HttpRequest,
  ) {
    const ctx = requestScope(request)
    const result = await this.services.queryBuilder.preview(body, ctx)
    await createAuditWriter().write({
      actorId: ctx.principal.userAccountId,
      actorRole: ctx.principal.roles[0] ?? null,
      realm: ctx.principal.realm,
      entityType: 'report_template',
      entityId: null,
      action: 'read',
      before: null,
      after: { row_count: result.total_row_count, trigger: 'preview' },
      reason: null,
      reasonCodeId: null,
      ip: request.ip ?? null,
      station: null,
      requestId: request.requestId,
    })
    return result
  }
}
