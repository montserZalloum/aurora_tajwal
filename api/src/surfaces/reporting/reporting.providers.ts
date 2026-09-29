import type {
  ReportQueryBuilder,
  ReportRunService,
  ReportScheduleService,
  ReportTemplateService,
  SemanticRegistry,
  PrintDataService,
} from './index.js'

export const REPORTING_SERVICES = Symbol('REPORTING_SERVICES')
export type ReportingServices = {
  semantic: SemanticRegistry
  queryBuilder: ReportQueryBuilder
  templates: ReportTemplateService
  runs: ReportRunService
  schedules: ReportScheduleService
  printData: PrintDataService
}
