import { Controller, Get, Inject, Param } from '@nestjs/common'
import { Public } from '../../platform/http/session.guard.js'
import { REPORTING_SERVICES, type ReportingServices } from './reporting.providers.js'

@Controller('print/data')
export class PrintDataController {
  constructor(@Inject(REPORTING_SERVICES) private readonly services: ReportingServices) {}

  @Public()
  @Get(':token')
  consume(@Param('token') token: string): Promise<unknown> {
    return this.services.printData.consume(token)
  }
}
