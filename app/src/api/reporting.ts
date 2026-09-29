import { useEffect, useRef } from 'react'
import { keepPreviousData, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import {
  reportPreviewResponseSchema,
  reportRunEnqueueResponseSchema,
  reportRunHistoryResponseSchema,
  reportRowsPageResponseSchema,
  reportRunRowSchema,
  reportSchedulesResponseSchema,
  reportScheduleRecipientsResponseSchema,
  reportScheduleRowSchema,
  reportTemplatesResponseSchema,
  reportTemplateRowSchema,
  semanticFieldsResponseSchema,
  type CreateReportTemplateRequest,
  type ForkReportTemplateRequest,
  type ReportDefinition,
  type ReportPreviewResponse,
  type ReportRowsPageResponse,
  type ReportRunEnqueueRequest,
  type ReportRunEnqueueResponse,
  type ReportRunHistoryResponse,
  type ReportRunRow,
  type ReportScheduleRequest,
  type ReportScheduleRecipientsResponse,
  type ReportScheduleRow,
  type ReportSchedulesResponse,
  type ReportTemplateRow,
  type ReportTemplatesResponse,
  type SemanticFieldsResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { keepPreviousWithin, qs, useAmbientClient } from './query-plumbing'

/**
 * Phase 8 reporting client — RP-1 (designer) and RP-2 (runner) (spec §4, §5).
 *
 * Every list route returns the CONVENTIONS §4 envelope `{rows,total_row_count}` (W3-1),
 * and every response is parsed by ONE contracts schema with `.parse` — a stray field or
 * a missing count is a query error, never a silently dropped row. `/semantic-fields`
 * carries the caller's effective `visibility` (W3-4).
 */

// ── query keys ───────────────────────────────────────────────────────────────

const RUNS_PREFIX = ['reporting', 'runs'] as const

const KEYS = {
  semanticFields: (root?: string) => ['reporting', 'semantic-fields', root ?? null] as const,
  templates: (params: ReportTemplatesQuery) =>
    ['reporting', 'templates', params.kind ?? null, params.status ?? null, params.reviewState ?? null] as const,
  preview: (root: string | null, definition: ReportDefinition, params: Record<string, unknown>) =>
    ['reporting', 'preview', root, JSON.stringify(definition), JSON.stringify(params)] as const,
  run: (id: string | null) => ['reporting', 'run', id] as const,
  runRows: (id: string | null, page: number, size: number) => ['reporting', 'run-rows', id, page, size] as const,
  runs: (params: ReportRunsQuery) =>
    ['reporting', 'runs', params.template ?? null, params.status ?? null, params.from ?? null, params.page ?? null, params.size ?? null] as const,
  schedules: () => ['reporting', 'schedules'] as const,
  scheduleRecipients: (templateId: string | null) => ['reporting', 'schedule-recipients', templateId] as const,
  all: () => ['reporting'] as const,
}

// ── semantic fields ──────────────────────────────────────────────────────────

export function useSemanticFields(root?: string): UseQueryResult<SemanticFieldsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<SemanticFieldsResponse, ApiError>(
    {
      queryKey: KEYS.semanticFields(root),
      queryFn: async () => semanticFieldsResponseSchema.parse(await api.get<unknown>(`/semantic-fields${qs({ root })}`)),
      enabled: hasProvider,
    },
    client,
  )
}

// ── templates ────────────────────────────────────────────────────────────────

export type ReportTemplatesQuery = {
  kind?: 'fixed' | 'authored'
  status?: 'draft' | 'published' | 'retired'
  reviewState?: 'reviewed' | 'unreviewed' | 'awaiting_customer_layout'
}

export function useReportTemplates(params: ReportTemplatesQuery = {}): UseQueryResult<ReportTemplatesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ReportTemplatesResponse, ApiError>(
    {
      queryKey: KEYS.templates(params),
      queryFn: async () => reportTemplatesResponseSchema.parse(await api.get<unknown>(`/report-templates${qs({
        kind: params.kind,
        status: params.status,
        review_state: params.reviewState,
      })}`)),
      enabled: hasProvider,
    },
    client,
  )
}

export function useCreateReportTemplate(): UseMutationResult<ReportTemplateRow, ApiError, CreateReportTemplateRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (input: CreateReportTemplateRequest) =>
        reportTemplateRowSchema.parse(await api.post<unknown>('/report-templates', input)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.all() }) },
    },
    client,
  )
}

export function useUpdateReportTemplate(): UseMutationResult<ReportTemplateRow, ApiError, { id: string; input: CreateReportTemplateRequest }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ id, input }) =>
        reportTemplateRowSchema.parse(await api.put<unknown>(`/report-templates/${id}`, input)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.all() }) },
    },
    client,
  )
}

export function usePublishReportTemplate(): UseMutationResult<ReportTemplateRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (id: string) =>
        reportTemplateRowSchema.parse(await api.post<unknown>(`/report-templates/${id}/publish`)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.all() }) },
    },
    client,
  )
}

export function useForkReportTemplate(): UseMutationResult<ReportTemplateRow, ApiError, { id: string; body?: ForkReportTemplateRequest }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ id, body }) =>
        reportTemplateRowSchema.parse(await api.post<unknown>(`/report-templates/${id}/fork`, body ?? {})),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.all() }) },
    },
    client,
  )
}

// ── preview (the designer's server round-trip) ───────────────────────────────

export function useReportPreview(
  root: string | null,
  definition: ReportDefinition,
  params: Record<string, unknown>,
  enabled = true,
): UseQueryResult<ReportPreviewResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ReportPreviewResponse, ApiError>(
    {
      queryKey: KEYS.preview(root, definition, params),
      queryFn: async () =>
        reportPreviewResponseSchema.parse(await api.post<unknown>('/report-templates/preview', {
          root,
          definition,
          params,
        })),
      enabled: hasProvider && root !== null && enabled,
      // A definition edit is a TUNING of the same preview: the previous rows stay
      // on screen while the new ones load, so the table never blanks on each edit.
      placeholderData: keepPreviousData,
    },
    client,
  )
}

// ── runs ─────────────────────────────────────────────────────────────────────

export function useEnqueueReportRun(): UseMutationResult<ReportRunEnqueueResponse, ApiError, ReportRunEnqueueRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (input: ReportRunEnqueueRequest) =>
        reportRunEnqueueResponseSchema.parse(await api.post<unknown>('/report-runs', input)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: RUNS_PREFIX }) },
    },
    client,
  )
}

export function useReportRun(id: string | null): UseQueryResult<ReportRunRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const invalidatedFor = useRef<string | null>(null)
  const result = useQuery<ReportRunRow, ApiError>(
    {
      queryKey: KEYS.run(id),
      queryFn: async () => reportRunRowSchema.parse(await api.get<unknown>(`/report-runs/${id}`)),
      enabled: hasProvider && id !== null,
      // R-2/A-15: progress is POLLED, never a pushed stream (PD-292/PD-469).
      refetchInterval: (query) => {
        const status = query.state.data?.status
        return status === 'queued' || status === 'running' ? 1_000 : false
      },
    },
    client,
  )
  const status = result.data?.status
  const runId = result.data?.id
  useEffect(() => {
    const settled = status === 'succeeded' || status === 'failed' || status === 'partial'
    if (!settled || !runId || invalidatedFor.current === runId) return
    invalidatedFor.current = runId
    void client.invalidateQueries({ queryKey: RUNS_PREFIX })
  }, [status, runId, client])
  return result
}

export function useReportRunRows(
  id: string | null,
  page: number,
  size: number,
  enabled = true,
): UseQueryResult<ReportRowsPageResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ReportRowsPageResponse, ApiError>(
    {
      queryKey: KEYS.runRows(id, page, size),
      queryFn: async () =>
        reportRowsPageResponseSchema.parse(await api.get<unknown>(`/report-runs/${id}/rows?page=${page}&size=${size}`)),
      enabled: hasProvider && id !== null && enabled,
      // Keep the previous page only while it is the SAME run; switching runs must not
      // show the prior run's rows under the new header (query-plumbing's parent rule).
      ...keepPreviousWithin(id),
    },
    client,
  )
}

export type ReportRunsQuery = {
  template?: string
  status?: string
  from?: string
  page?: number
  size?: number
}

export function useReportRuns(params: ReportRunsQuery = {}): UseQueryResult<ReportRunHistoryResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ReportRunHistoryResponse, ApiError>(
    {
      queryKey: KEYS.runs(params),
      queryFn: async () => reportRunHistoryResponseSchema.parse(await api.get<unknown>(`/report-runs${qs({
        template: params.template,
        status: params.status,
        from: params.from,
        page: params.page,
        size: params.size,
      })}`)),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * The stored export is downloaded through the API, never regenerated in the
 * browser (spec §2.3); the URL is what an `<a href>` carries, so the session
 * cookie travels with the click.
 */
export function reportExportUrl(runId: string, format: 'xlsx' | 'pdf'): string {
  return `/api/report-runs/${runId}/export/${format}`
}

// ── schedules ────────────────────────────────────────────────────────────────

export function useReportSchedules(): UseQueryResult<ReportSchedulesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ReportSchedulesResponse, ApiError>(
    {
      queryKey: KEYS.schedules(),
      queryFn: async () => reportSchedulesResponseSchema.parse(await api.get<unknown>('/report-schedules')),
      enabled: hasProvider,
    },
    client,
  )
}

export function useReportScheduleRecipients(templateId: string | null): UseQueryResult<ReportScheduleRecipientsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ReportScheduleRecipientsResponse, ApiError>(
    {
      queryKey: KEYS.scheduleRecipients(templateId),
      queryFn: async () => reportScheduleRecipientsResponseSchema.parse(
        await api.get<unknown>(`/report-schedules/${templateId}/recipients`),
      ),
      enabled: hasProvider && templateId !== null && templateId !== '',
    },
    client,
  )
}

export function useCreateReportSchedule(): UseMutationResult<ReportScheduleRow, ApiError, ReportScheduleRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (input: ReportScheduleRequest) =>
        reportScheduleRowSchema.parse(await api.post<unknown>('/report-schedules', input)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.schedules() }) },
    },
    client,
  )
}

export function usePauseReportSchedule(): UseMutationResult<ReportScheduleRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (id: string) =>
        reportScheduleRowSchema.parse(await api.post<unknown>(`/report-schedules/${id}/pause`)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.schedules() }) },
    },
    client,
  )
}

export function useResumeReportSchedule(): UseMutationResult<ReportScheduleRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (id: string) =>
        reportScheduleRowSchema.parse(await api.post<unknown>(`/report-schedules/${id}/resume`)),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.schedules() }) },
    },
    client,
  )
}

// ── user-facing labels for server codes (never an enum key or messageEn) ─────

/** Arabic labels for EVERY enum domain the server can expose
 *  (`api/src/surfaces/reporting/enum-domains.ts`); a value with no label falls back
 *  to itself, which is only correct where the wire value is already user text. */
const ENUM_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'person.gender': { male: 'ذكر', female: 'أنثى' },
  'person.employee_status': { draft: 'مسوّدة', probation: 'تحت التجربة', active: 'نشط', suspended: 'موقوف', archived: 'مؤرشف' },
  'employment_contract.attendance_type': { شهري: 'شهري', شفتات: 'شفتات', يوميات: 'يوميات', مقطوع: 'مقطوع' },
  'payslip.version_kind': { audit: 'تدقيق', post_audit: 'تدقيق لاحق', payment: 'صرف' },
  'payslip.payslip_status': { computed: 'محتسَبة', halted: 'محجوبة', approved: 'معتمدة', settled: 'مصروفة', held: 'موقوفة' },
  'billing_line.hour_class': {
    regular: 'عادي', overtime: 'إضافي', overtime_holiday: 'إضافي عطلة', rest_pay: 'بدل راحة',
    holiday_unworked: 'عطلة غير معمولة', non_labor: 'غير عملي',
  },
  'billing_line.uom': { hour: 'ساعة', month: 'شهر', unit: 'وحدة' },
  'billing_line.status': { draft: 'مسوّدة', held: 'موقوفة', invoiced: 'مفوترة', void: 'ملغاة' },
  'advance.status': {
    requested: 'مطلوبة', under_review: 'تحت المراجعة', approved: 'معتمدة', disbursed: 'مصروفة',
    completed: 'مكتملة', rejected: 'مرفوضة', cancelled: 'ملغاة',
  },
  'exception_ledger.kind': { applied: 'مطبّق', reversal: 'عكس' },
  'fixed:exceptions_ledger.kind': { applied: 'مطبّق', reversal: 'عكس' },
  'profitability.scope_kind': {
    commercial_contract: 'عقد تجاري', work_package: 'حزمة عمل', client: 'عميل', site: 'موقع', department: 'قسم',
  },
  'fixed:ss_coverage_exceptions.coverage_basis': {
    monthly_salaried: 'شهري', daily_threshold_met: 'تجاوز حد الأيام', first_month_below_16: 'أول شهر أقل من 16',
    below_threshold: 'دون الحد', not_enrolled: 'غير مشترك', enrolled_override: 'اشتراك بتجاوز',
  },
  'fixed:ss_coverage_exceptions.pot_warning': {
    none: 'بلا تنبيه', pot_below_actual: 'الوعاء أقل من الفعلي', pot_above_actual: 'الوعاء أعلى من الفعلي',
    pot_above_ceiling: 'الوعاء أعلى من السقف',
  },
  'fixed:eos_accrual.reason': {
    no_active_contract: 'لا عقد سارٍ', eos_wage_base_unsupported: 'أساس الأجر غير مدعوم', not_computed: 'غير محتسب',
  },
  eos_accrual_reason: {
    no_active_contract: 'لا عقد سارٍ', eos_wage_base_unsupported: 'أساس الأجر غير مدعوم', not_computed: 'غير محتسب',
  },
  'fixed:cross_statement_duplicates.kind': { cross_statement_duplicate: 'تكرار عبر الكشوف' },
  'fixed:cross_statement_duplicates.severity': { info: 'معلومة', normal: 'عادي', high: 'مرتفع', critical: 'حرج' },
  'fixed:payslip_statement.version_kind': { audit: 'تدقيق', post_audit: 'تدقيق لاحق', payment: 'صرف' },
  'fixed:payslip_statement.line_type': {
    basic: 'أساسي', rest_entitlement: 'استحقاق راحة', holiday_allowance: 'بدل عطلة', overtime: 'إضافي',
    rest_day_work: 'عمل يوم راحة', holiday_work: 'عمل عطلة', allowance_general: 'بدل عام',
    allowance_personal: 'بدل شخصي', allowance_purpose: 'بدل غاية', bonus: 'مكافأة', leave_pay: 'أجر إجازة',
    difference_positive: 'فرق موجب', difference_negative: 'فرق سالب', advance_repayment: 'استرداد سلفة',
    penalty: 'جزاء', ss_employee: 'ضمان — حصة العامل', ss_employer_display: 'ضمان — حصة الشركة (عرض)',
    income_tax: 'ضريبة دخل', eos_accrual: 'استحقاق نهاية الخدمة', settlement_component: 'بند تسوية',
    transfer_in: 'تحويل وارد', transfer_out: 'تحويل صادر',
  },
}

export function arabicEnumValue(enumSource: string | null | undefined, value: unknown): string {
  const raw = String(value)
  return (enumSource ? ENUM_LABELS[enumSource]?.[raw] : undefined) ?? raw
}

const FILTER_USE_LABELS: Readonly<Record<string, string>> = {
  filter: 'المرشّحات',
  group_by: 'التجميع',
  sort: 'الترتيب',
  totals: 'الإجماليات',
}

/**
 * The one place a server error becomes Arabic for the two screens: never
 * `messageEn`, and never the raw field key — a `FieldNotFilterable` names the
 * field by its Arabic label when the caller has the semantic fields in hand.
 */
export function reportingErrorMessage(error: ApiError, labelByKey?: ReadonlyMap<string, string>): string {
  if (error.code === 'FieldNotFilterable') {
    const key = typeof error.details.field === 'string' ? error.details.field : null
    const label = key ? labelByKey?.get(key) : undefined
    const use = typeof error.details.use === 'string' ? FILTER_USE_LABELS[error.details.use] : undefined
    if (label && use) return `الحقل «${label}» غير متاح في ${use}`
    return 'أحد الحقول المختارة غير متاح في هذا الجزء من تعريف التقرير'
  }
  if (error.messageAr) return error.messageAr
  return 'تعذّر تنفيذ الطلب'
}

const RUN_ERROR_LABELS: Readonly<Record<string, string>> = {
  RunNotSucceeded: 'لم يكتمل التشغيل بنجاح',
  ScheduleCreatorLacksAccess: 'منشئ الجدولة لم يعد يملك صلاحية تشغيل التقرير',
  StaleRunAbandoned: 'توقف التشغيل قبل اكتماله',
  ExportTooLarge: 'حجم التقرير يتجاوز الحد المدعوم',
  ExportRowsChanged: 'تغيّرت صفوف التشغيل أثناء إنشاء التصدير',
  ExportGenerationFailed: 'تعذّر إنشاء ملف التصدير',
  ReportExportUnavailable: 'التصدير المطلوب غير متاح حالياً',
  PermissionDenied: 'ليست لديك الصلاحية اللازمة',
  ValidationFailed: 'تعريف التقرير أو معاملاته غير صالحة',
}

export function reportRunErrorLabel(error: string | null): string | null {
  if (!error) return null
  const separator = error.indexOf(':')
  const code = separator === -1 ? error : error.slice(0, separator)
  return RUN_ERROR_LABELS[code] ?? 'تعذّر إكمال التشغيل'
}

// ── payload types re-exported so a page imports one module ───────────────────

export type {
  CreateReportTemplateRequest,
  ForkReportTemplateRequest,
  ReportDefinition,
  ReportPreviewResponse,
  ReportRowsPageResponse,
  ReportRunEnqueueRequest,
  ReportRunEnqueueResponse,
  ReportRunHistoryResponse,
  ReportRunRow,
  ReportScheduleRequest,
  ReportScheduleRow,
  ReportSchedulesResponse,
  ReportTemplateRow,
  ReportTemplatesResponse,
  SemanticFieldResponseRow,
  SemanticFieldsResponse,
} from '@tajwal/contracts'
