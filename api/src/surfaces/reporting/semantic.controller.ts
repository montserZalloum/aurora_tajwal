import { Controller, Get, Inject, Query, Req } from '@nestjs/common'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { REPORTING_SERVICES, type ReportingServices } from './reporting.providers.js'

@Controller('semantic-fields')
export class SemanticFieldsController {
  constructor(@Inject(REPORTING_SERVICES) private readonly services: ReportingServices) {}

  @RequirePermission('reporting.semantic_field.read')
  @Get()
  list(@Query('root') root: string | undefined, @Req() request: HttpRequest) {
    return this.services.semantic.list(requestScope(request), root)
  }
}
