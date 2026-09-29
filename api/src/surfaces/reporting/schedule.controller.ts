import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common'
import { reportScheduleRequestSchema } from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { REPORTING_SERVICES, type ReportingServices } from './reporting.providers.js'

@Controller('report-schedules')
export class ReportSchedulesController {
  constructor(@Inject(REPORTING_SERVICES) private readonly services: ReportingServices) {}

  @RequirePermission('reporting.report_schedule.manage')
  @Get()
  list(@Req() request: HttpRequest) {
    return this.services.schedules.list(requestScope(request))
  }

  @RequirePermission('reporting.report_schedule.manage')
  @Get(':templateId/recipients')
  recipients(@Param('templateId') templateId: string, @Req() request: HttpRequest) {
    return this.services.schedules.recipients(templateId, requestScope(request))
  }

  @RequirePermission('reporting.report_schedule.manage')
  @Get(':id')
  get(@Param('id') id: string, @Req() request: HttpRequest) {
    return this.services.schedules.get(id, requestScope(request))
  }

  @RequirePermission('reporting.report_schedule.manage')
  @Post()
  create(
    @Body(zodBody(reportScheduleRequestSchema)) body: ReturnType<typeof reportScheduleRequestSchema.parse>,
    @Req() request: HttpRequest,
  ) {
    return this.services.schedules.create(body, requestScope(request), {
      requestId: request.requestId,
      ip: request.ip ?? null,
    })
  }

  @RequirePermission('reporting.report_schedule.manage')
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body(zodBody(reportScheduleRequestSchema)) body: ReturnType<typeof reportScheduleRequestSchema.parse>,
    @Req() request: HttpRequest,
  ) {
    return this.services.schedules.update(id, body, requestScope(request), {
      requestId: request.requestId,
      ip: request.ip ?? null,
    })
  }

  @RequirePermission('reporting.report_schedule.manage')
  @HttpCode(200)
  @Post(':id/pause')
  pause(@Param('id') id: string, @Req() request: HttpRequest) {
    return this.services.schedules.pause(id, requestScope(request), {
      requestId: request.requestId,
      ip: request.ip ?? null,
    })
  }

  @RequirePermission('reporting.report_schedule.manage')
  @HttpCode(200)
  @Post(':id/resume')
  resume(@Param('id') id: string, @Req() request: HttpRequest) {
    return this.services.schedules.resume(id, requestScope(request), {
      requestId: request.requestId,
      ip: request.ip ?? null,
    })
  }
}
