import { Module } from '@nestjs/common'
import {
  createReportQueryBuilder,
  createReportTemplateService,
  createSemanticRegistry,
} from './index.js'
import { SemanticFieldsController } from './semantic.controller.js'
import { ReportTemplatesController } from './template.controller.js'
import { FixedReportsController } from './fixed.controller.js'
import { REPORTING_SERVICES } from './reporting.providers.js'

@Module({
  controllers: [SemanticFieldsController, ReportTemplatesController, FixedReportsController],
  providers: [{
    provide: REPORTING_SERVICES,
    useFactory: () => ({
      semantic: createSemanticRegistry(),
      queryBuilder: createReportQueryBuilder(),
      templates: createReportTemplateService(),
    }),
  }],
})
export class ReportingModule {}
