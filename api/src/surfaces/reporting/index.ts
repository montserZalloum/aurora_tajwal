import type {
  CreateReportTemplateRequest,
  FixedReportResult,
  FilterTree,
  PrintTokenIssueResponse,
  ReportDefinition,
  ReportPreviewRequest,
  ReportPreviewResponse,
  ReportRunEnqueueResponse,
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
import type { CloseHookEvent } from '../../money/payroll/close/close-hooks.js'
import type { Tx } from '../../platform/db/tx.js'
import { owedBy } from '../../operations/attendance/not-implemented.js'

/**
 * The root-to-read-permission boundary for authored and fixed reports (A-23).
 * Each code exists in api/test/authz/matrix.ts PERMISSIONS / GRID; services and
 * fixtures read this table instead of copying permission strings.
 */
export const ROOT_READ_PERMISSION = {
  person: 'identity.person.read',
  employment_contract: 'identity.contract.read',
  attendance_day: 'attendance.attendance_record.read',
  classified_day: 'payroll.ss.read',
  payslip: 'payroll.payslip.read',
  billing_line: 'billing.billing_sheet.read',
  advance: 'payroll.advance.read',
  exception_ledger: 'reporting.exception.read',
  profitability: 'billing.profitability.read',
  coverage_commitment: 'billing.coverage.read',
  roster_assignment: 'rostering.assignment.read',
  'fixed:profitability': 'billing.profitability.read',
  'fixed:roster_variance': 'rostering.variance.read',
  'fixed:special_period_gap': 'rostering.special_period.read',
  'fixed:exceptions_ledger': 'reporting.exception.read',
  'fixed:ss_coverage_exceptions': 'payroll.ss.read',
  'fixed:advances_reconciliation': 'payroll.advance.read',
  'fixed:opening_balance_reconciliation': 'payroll.opening_balance.manage',
  'fixed:cleaning_report': 'attendance.import.run',
  'fixed:cross_statement_duplicates': 'payroll.payslip.read',
  'fixed:payroll_version_diff': 'payroll.run.read',
  'fixed:coverage_commitment': 'billing.coverage.read',
  'fixed:hire_date_coverage': 'identity.person.read',
  'fixed:eos_accrual': 'payroll.eos.read',
  'fixed:payslip_statement': 'payroll.payslip.read',
  'fixed:audit_timeline': 'audit.audit_event.read',
  'fixed:monthly_statement': 'payroll.payslip.read',
} as const satisfies Readonly<Record<string, string>>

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
  enqueue(input: { template_id?: string; key?: string; params: Record<string, unknown>; exports: readonly ('xlsx' | 'pdf')[] }, ctx: ScopeContext): Promise<ReportRunEnqueueResponse>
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
  issue(runId: string, ctx: ScopeContext): Promise<PrintTokenIssueResponse>
  consume(token: string): Promise<unknown>
}
export function createPrintDataService(): PrintDataService {
  return owedBy('PrintDataService', 'P8-T10')
}

export interface FixedReportRegistry {
  keys(): readonly string[]
  run(key: string, params: Record<string, unknown>, ctx: ScopeContext): Promise<FixedReportResult>
}
export function createFixedReportRegistry(): FixedReportRegistry {
  return owedBy('FixedReportRegistry', 'P8-T11')
}

/** Close-hook entry point; implementations join the accounting-period transaction. */
export function onAccountingPeriodClosed(event: CloseHookEvent, tx: Tx): Promise<void> {
  return owedBy('onAccountingPeriodClosed', 'P8-T08', { event, tx })
}
