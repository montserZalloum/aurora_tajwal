import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, StreamableFile } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  reportRunEnqueueRequestSchema,
  type ReportRunRow,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { REPORTING_SERVICES, type ReportingServices } from './reporting.providers.js'

function queryNumber(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback
  if (!/^\d+$/.test(value)) throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'معاملات الصفحة غير صالحة',
    messageEn: `${name} must be a positive integer`,
    details: { [name]: value },
  })
  return Number(value)
}

function assertExportFormat(value: string): 'xlsx' | 'pdf' {
  if (value === 'xlsx' || value === 'pdf') return value
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'صيغة التصدير غير مدعومة',
    messageEn: 'report export format must be xlsx or pdf',
    details: { format: value },
  })
}

@Controller('report-runs')
export class ReportRunsController {
  constructor(@Inject(REPORTING_SERVICES) private readonly services: ReportingServices) {}

  @RequirePermission('reporting.report.run')
  @HttpCode(202)
  @Post()
  enqueue(
    @Body(zodBody(reportRunEnqueueRequestSchema)) body: ReturnType<typeof reportRunEnqueueRequestSchema.parse>,
    @Req() request: HttpRequest,
  ) {
    return this.services.runs.enqueue({ ...body, trace_id: request.traceId }, requestScope(request))
  }

  @RequirePermission('reporting.report.run')
  @Get()
  history(
    @Query() query: Record<string, string | string[] | undefined>,
    @Req() request: HttpRequest,
  ) {
    const one = (key: string): string | undefined => {
      const value = query[key]
      return Array.isArray(value) ? value[0] : value
    }
    return this.services.runs.history({
      template: one('template'),
      status: one('status'),
      from: one('from'),
      page: queryNumber(one('page'), 'page', 1),
      size: queryNumber(one('size'), 'size', 50),
    }, requestScope(request))
  }

  @RequirePermission('reporting.report.run')
  @Get(':id/export/:format')
  async export(
    @Param('id') id: string,
    @Param('format') formatParam: string,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    const ctx = requestScope(request)
    const format = assertExportFormat(formatParam)
    const result = await this.services.runs.export(id, format, ctx)
    // PD-620: downloading an existing report is a read, not a state change.
    response.setHeader('Content-Type', result.contentType)
    response.setHeader('Content-Disposition', `attachment; filename="${result.run.id}.${format}"`)
    return new StreamableFile(Buffer.from(result.bytes))
  }

  @RequirePermission('reporting.report.run')
  @Get(':id/rows')
  async rows(
    @Param('id') id: string,
    @Query('page') pageQuery: string | undefined,
    @Query('size') sizeQuery: string | undefined,
    @Req() request: HttpRequest,
  ) {
    const ctx = requestScope(request)
    await this.services.runs.get(id, ctx)
    const result = await this.services.runs.rows(
      id,
      queryNumber(pageQuery, 'page', 1),
      queryNumber(sizeQuery, 'size', 50),
      ctx,
    )
    return result
  }

  @RequirePermission('reporting.report.run')
  @Get(':id')
  async get(@Param('id') id: string, @Req() request: HttpRequest): Promise<ReportRunRow> {
    const run = await this.services.runs.get(id, requestScope(request))
    return { ...run, scope_snapshot: { scopes: run.scope_snapshot.scopes } }
  }
}
