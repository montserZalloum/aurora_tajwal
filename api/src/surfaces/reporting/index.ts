import type {
  CreateReportTemplateRequest,
  FixedReportResult,
  FilterTree,
  PrintTokenIssueResponse,
  ReportDefinition,
  ReportPreviewRequest,
  ReportPreviewResponse,
  ReportRunEnqueueResponse,
  ReportRunEnqueueRequest,
  ReportRunHistoryResponse,
  ReportRowsPageResponse,
  ReportRunRow,
  ReportScheduleRequest,
  ReportScheduleRecipientsResponse,
  ReportScheduleRow,
  ReportSchedulesResponse,
  ReportTemplateRow,
  ReportTemplatesResponse,
  RetireReportTemplateRequest,
  SemanticFieldRow,
  SemanticFieldsResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { CloseHookEvent } from '../../money/payroll/close/close-hooks.js'
import type { Tx } from '../../platform/db/tx.js'
import { createSemanticRegistry as semanticRegistry } from './semantic.service.js'
import { compileReportFilter as filterCompiler } from './filter-compiler.js'
import { createReportQueryBuilder as reportQueryBuilder } from './query-builder.service.js'
import { createReportTemplateService as reportTemplateService } from './template.service.js'
import { createFixedReportRegistryImpl } from './fixed/registry.js'
import { createReportRunService as reportRunService } from './run.service.js'
import { createReportScheduleService as reportScheduleService, onAccountingPeriodClosed as reportScheduleClosed } from './schedule.service.js'
import { createPdfExporter as pdfExporter, createPrintDataService as printDataService } from './export/pdf.js'
import type { PdfExportOptions } from './export/pdf.js'
export type { PdfExportOptions } from './export/pdf.js'
import type { ReportScheduleAuditRequest } from './schedule.service.js'
import { createExcelJsXlsxExporter } from './export/xlsx.js'
import {
  configureReportRunDrainer,
  createReportRunDrainer,
  startReportRunDrain,
  type ReportRunDrainer,
} from './run-drain.js'

function productionDrainer(): ReportRunDrainer {
  return configureReportRunDrainer(() => createReportRunDrainer({
    queryBuilder: createReportQueryBuilder(),
    fixedRegistry: createFixedReportRegistry,
    xlsxExporter: createXlsxExporter,
    pdfExporter: createPdfExporter,
  }))
}

/**
 * The root-to-read-permission boundary for authored and fixed reports (A-23).
 * Each code exists in api/test/authz/matrix.ts PERMISSIONS / GRID; services and
 * fixtures read this table instead of copying permission strings.
 */
export { ROOT_READ_PERMISSION } from './root-permissions.js'

export interface SemanticRegistry {
  list(ctx: ScopeContext, root?: string): Promise<SemanticFieldsResponse>
  get(root: string, key: string): Promise<SemanticFieldRow | null>
}
export function createSemanticRegistry(): SemanticRegistry {
  return semanticRegistry()
}

export interface ReportFilterCompiler {
  compileReportFilter(tree: FilterTree, fields: readonly SemanticFieldRow[], values: unknown[]): string
}
export function createReportFilterCompiler(): ReportFilterCompiler {
  return { compileReportFilter: filterCompiler }
}
export function compileReportFilter(tree: FilterTree, fields: readonly SemanticFieldRow[], values: unknown[]): string {
  return filterCompiler(tree, fields, values)
}

export interface ReportQueryBuilder {
  preview(request: ReportPreviewRequest, ctx: ScopeContext): Promise<ReportPreviewResponse>
  validate(root: string, definition: ReportDefinition, params: Record<string, unknown>, ctx: ScopeContext): Promise<void>
  run(root: string, definition: ReportDefinition, params: Record<string, unknown>, ctx: ScopeContext, rowLimit?: number): Promise<{
    rows: Record<string, unknown>[]
    total_row_count: number
    totals: Record<string, { value: string; row_count: number }>
  }>
  rows(run: ReportRunRow, page: number, size: number, ctx: ScopeContext): Promise<ReportRowsPageResponse>
  totals(root: string, definition: ReportDefinition, params: Record<string, unknown>, ctx: ScopeContext): Promise<Record<string, { value: string; row_count: number }>>
}
export function createReportQueryBuilder(): ReportQueryBuilder {
  return reportQueryBuilder()
}

export interface ReportTemplateService {
  list(ctx: ScopeContext): Promise<ReportTemplatesResponse>
  get(id: string, ctx: ScopeContext): Promise<ReportTemplateRow>
  create(input: CreateReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow>
  update(id: string, input: CreateReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow>
  publish(id: string, ctx: ScopeContext): Promise<ReportTemplateRow>
  fork(id: string, ctx: ScopeContext): Promise<ReportTemplateRow>
  retire(id: string, input: RetireReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow>
}
export function createReportTemplateService(): ReportTemplateService {
  return reportTemplateService()
}

export interface ReportRunService {
  enqueue(input: ReportRunEnqueueRequest & { trace_id?: string }, ctx: ScopeContext): Promise<ReportRunEnqueueResponse>
  get(id: string, ctx: ScopeContext): Promise<ReportRunRow>
  rows(id: string, page: number, size: number, ctx: ScopeContext): Promise<ReportRowsPageResponse>
  history(query: { template?: string; status?: string; from?: string; page: number; size: number }, ctx: ScopeContext): Promise<ReportRunHistoryResponse>
  export(id: string, format: 'xlsx' | 'pdf', ctx: ScopeContext): Promise<{ run: ReportRunRow; bytes: Uint8Array; contentType: string }>
  drainReportRuns(): Promise<void>
  sweepReportSchedules(now: Date): Promise<void>
  whenReportDrainIdle(): Promise<void>
}
export function createReportRunService(): ReportRunService {
  return reportRunService({
    drainer: productionDrainer(),
    queryBuilder: createReportQueryBuilder(),
    fixedRegistry: createFixedReportRegistry,
    xlsxExporter: createXlsxExporter,
    pdfExporter: createPdfExporter,
  })
}
export function drainReportRuns(): Promise<void> {
  return productionDrainer().drainReportRuns()
}
export function whenReportDrainIdle(): Promise<void> {
  return productionDrainer().whenReportDrainIdle()
}

export interface ReportScheduleService {
  list(ctx: ScopeContext): Promise<ReportSchedulesResponse>
  recipients(templateId: string, ctx: ScopeContext): Promise<ReportScheduleRecipientsResponse>
  get(id: string, ctx: ScopeContext): Promise<ReportScheduleRow>
  create(input: ReportScheduleRequest, ctx: ScopeContext, request?: ReportScheduleAuditRequest): Promise<ReportScheduleRow>
  update(id: string, input: ReportScheduleRequest, ctx: ScopeContext, request?: ReportScheduleAuditRequest): Promise<ReportScheduleRow>
  pause(id: string, ctx: ScopeContext, request?: ReportScheduleAuditRequest): Promise<ReportScheduleRow>
  resume(id: string, ctx: ScopeContext, request?: ReportScheduleAuditRequest): Promise<ReportScheduleRow>
  sweepReportSchedules(now: Date): Promise<void>
}
export function createReportScheduleService(): ReportScheduleService {
  return reportScheduleService()
}
export function sweepReportSchedules(now: Date): Promise<void> {
  return reportRunService({
    drainer: productionDrainer(),
    queryBuilder: createReportQueryBuilder(),
    fixedRegistry: createFixedReportRegistry,
    xlsxExporter: createXlsxExporter,
    pdfExporter: createPdfExporter,
  }).sweepReportSchedules(now)
}

export interface XlsxExporter {
  export(run: ReportRunRow, ctx: ScopeContext): Promise<Uint8Array>
}
export function createXlsxExporter(): XlsxExporter {
  return createExcelJsXlsxExporter()
}

export interface PdfExporter {
  export(run: ReportRunRow, ctx: ScopeContext): Promise<Uint8Array>
}
export function createPdfExporter(options: PdfExportOptions = {}): PdfExporter {
  return pdfExporter(createPrintDataService(), options)
}

export interface PrintDataService {
  issue(runId: string, ctx: ScopeContext): Promise<PrintTokenIssueResponse>
  consume(token: string, ctx?: ScopeContext): Promise<unknown>
}
let sharedPrintDataService: PrintDataService | undefined
export function createPrintDataService(): PrintDataService {
  sharedPrintDataService ??= printDataService({
    getRunService: () => createReportRunService(),
    queryBuilder: createReportQueryBuilder(),
  })
  return sharedPrintDataService
}

export interface FixedReportRegistry {
  keys(): readonly string[]
  run(key: string, params: Record<string, unknown>, ctx: ScopeContext): Promise<FixedReportResult>
}
export function createFixedReportRegistry(): FixedReportRegistry {
  return createFixedReportRegistryImpl()
}

/** Close-hook entry point; implementations join the accounting-period transaction. */
export function onAccountingPeriodClosed(event: CloseHookEvent, tx: Tx): Promise<void> {
  return reportScheduleClosed(event, tx)
}

export { startReportRunDrain }
