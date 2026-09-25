import type {
  CreateReportTemplateRequest,
  FilterTree,
  ReportDefinition,
  ReportPreviewRequest,
  ReportPreviewResponse,
  ReportRowsPageResponse,
  ReportRunRow,
  ReportScheduleRequest,
  ReportScheduleRow,
  ReportTemplateRow,
  RetireReportTemplateRequest,
  SemanticFieldRow,
  SemanticFieldsResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { owedBy } from '../../operations/attendance/not-implemented.js'

export interface SemanticRegistry {
  list(ctx: ScopeContext, root?: string): Promise<SemanticFieldsResponse>
  get(root: string, key: string): Promise<SemanticFieldRow | null>
}
export function createSemanticRegistry(): SemanticRegistry {
  return owedBy('SemanticRegistry', 'P8-T03')
}

export interface ReportFilterCompiler {
  compileReportFilter(tree: FilterTree, fields: readonly SemanticFieldRow[], values: unknown[]): string
}
export function createReportFilterCompiler(): ReportFilterCompiler {
  return owedBy('ReportFilterCompiler', 'P8-T04')
}
export function compileReportFilter(tree: FilterTree, fields: readonly SemanticFieldRow[], values: unknown[]): string {
  return owedBy('compileReportFilter', 'P8-T04', { tree, fields, values })
}

export interface ReportQueryBuilder {
  preview(request: ReportPreviewRequest, ctx: ScopeContext): Promise<ReportPreviewResponse>
  rows(run: ReportRunRow, page: number, size: number, ctx: ScopeContext): Promise<ReportRowsPageResponse>
  totals(definition: ReportDefinition, params: Record<string, unknown>, ctx: ScopeContext): Promise<Record<string, { value: string; row_count: number }>>
}
export function createReportQueryBuilder(): ReportQueryBuilder {
  return owedBy('ReportQueryBuilder', 'P8-T04')
}

export interface ReportTemplateService {
  list(ctx: ScopeContext): Promise<ReportTemplateRow[]>
  get(id: string, ctx: ScopeContext): Promise<ReportTemplateRow>
  create(input: CreateReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow>
  update(id: string, input: CreateReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow>
  publish(id: string, ctx: ScopeContext): Promise<ReportTemplateRow>
  fork(id: string, ctx: ScopeContext): Promise<ReportTemplateRow>
  retire(id: string, input: RetireReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow>
}
export function createReportTemplateService(): ReportTemplateService {
  return owedBy('ReportTemplateService', 'P8-T04')
}

export interface ReportRunService {
  enqueue(input: { template_id?: string; key?: string; params: Record<string, unknown>; exports: readonly ('xlsx' | 'pdf')[] }, ctx: ScopeContext): Promise<{ run_id: string }>
  get(id: string, ctx: ScopeContext): Promise<ReportRunRow>
  rows(id: string, page: number, size: number, ctx: ScopeContext): Promise<ReportRowsPageResponse>
  drainReportRuns(): Promise<void>
  sweepReportSchedules(now: Date): Promise<void>
  whenReportDrainIdle(): Promise<void>
}
export function createReportRunService(): ReportRunService {
  return owedBy('ReportRunService', 'P8-T08')
}
export function drainReportRuns(): Promise<void> {
  return owedBy('drainReportRuns', 'P8-T08')
}
export function whenReportDrainIdle(): Promise<void> {
  return owedBy('whenReportDrainIdle', 'P8-T08')
}

export interface ReportScheduleService {
  list(ctx: ScopeContext): Promise<ReportScheduleRow[]>
  create(input: ReportScheduleRequest, ctx: ScopeContext): Promise<ReportScheduleRow>
  update(id: string, input: ReportScheduleRequest, ctx: ScopeContext): Promise<ReportScheduleRow>
  pause(id: string, ctx: ScopeContext): Promise<ReportScheduleRow>
  resume(id: string, ctx: ScopeContext): Promise<ReportScheduleRow>
  sweepReportSchedules(now: Date): Promise<void>
}
export function createReportScheduleService(): ReportScheduleService {
  return owedBy('ReportScheduleService', 'P8-T08')
}
export function sweepReportSchedules(now: Date): Promise<void> {
  return owedBy('sweepReportSchedules', 'P8-T08', { now })
}

export interface XlsxExporter {
  export(run: ReportRunRow, ctx: ScopeContext): Promise<Uint8Array>
}
export function createXlsxExporter(): XlsxExporter {
  return owedBy('XlsxExporter', 'P8-T09')
}

export interface PdfExporter {
  export(run: ReportRunRow, ctx: ScopeContext): Promise<Uint8Array>
}
export function createPdfExporter(): PdfExporter {
  return owedBy('PdfExporter', 'P8-T10')
}

export interface PrintDataService {
  consume(token: string): Promise<unknown>
}
export function createPrintDataService(): PrintDataService {
  return owedBy('PrintDataService', 'P8-T10')
}

export interface FixedReportRegistry {
  keys(): readonly string[]
  run(key: string, params: Record<string, unknown>, ctx: ScopeContext): Promise<ReportPreviewResponse>
}
export function createFixedReportRegistry(): FixedReportRegistry {
  return owedBy('FixedReportRegistry', 'P8-T11')
}
