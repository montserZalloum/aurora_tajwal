import { Inject, Module } from '@nestjs/common'
import {
  createReportQueryBuilder,
  createReportRunService,
  createReportScheduleService,
  createReportTemplateService,
  createPrintDataService,
  createSemanticRegistry,
  onAccountingPeriodClosed,
  startReportRunDrain,
} from './index.js'
import { SemanticFieldsController } from './semantic.controller.js'
import { ReportTemplatesController } from './template.controller.js'
import { FixedReportsController } from './fixed.controller.js'
import { REPORTING_SERVICES } from './reporting.providers.js'
import { ReportRunsController } from './run.controller.js'
import { ReportSchedulesController } from './schedule.controller.js'
import { PrintDataController } from './print.controller.js'
import { closeHooks } from '../../money/payroll/index.js'
import type { ReportingServices } from './reporting.providers.js'

@Module({
  controllers: [SemanticFieldsController, ReportTemplatesController, FixedReportsController, ReportRunsController, ReportSchedulesController, PrintDataController],
  providers: [{
    provide: REPORTING_SERVICES,
    useFactory: () => ({
      semantic: createSemanticRegistry(),
      queryBuilder: createReportQueryBuilder(),
      templates: createReportTemplateService(),
      runs: createReportRunService(),
      schedules: createReportScheduleService(),
      printData: createPrintDataService(),
    }),
  }],
})
export class ReportingModule {
  constructor(@Inject(REPORTING_SERVICES) services: ReportingServices) {
    closeHooks.register('reporting', async (event) => {
      if (event.phase === 'after_approve') await onAccountingPeriodClosed(event, event.tx)
    })
    startReportRunDrain((now) => services.schedules.sweepReportSchedules(now))
  }
}
