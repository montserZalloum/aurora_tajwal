import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { id, periodString } from '../common.js'
import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX } from '../pagination.js'
import { reportDefinitionSchema } from './definition.js'

export const REPORT_RUN_STATUSES = ['queued','running','succeeded','failed','partial'] as const
export const REPORT_RUN_TRIGGERS = ['manual','scheduled','preview'] as const
export const REPORT_EXPORT_FORMATS = ['xlsx','pdf'] as const

export const reportRunEnqueueRequestSchema = z.strictObject({
  template_id: id.optional(),
  key: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  exports: z.array(z.enum(REPORT_EXPORT_FORMATS)).default([]),
}).superRefine((request, ctx) => {
  if ((request.template_id === undefined) === (request.key === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['template_id'], message: 'provide exactly one of template_id or key' })
  }
})
export type ReportRunEnqueueRequest = z.infer<typeof reportRunEnqueueRequestSchema>

export const reportRunRowSchema = z.strictObject({
  id,
  template_id: id,
  template_version: z.int().positive(),
  legal_entity_id: id,
  requested_by: id,
  trigger: z.enum(REPORT_RUN_TRIGGERS),
  schedule_id: id.nullable(),
  period_ref: z.string().nullable(),
  params: z.record(z.string(), z.unknown()),
  scope_snapshot: z.record(z.string(), z.unknown()),
  queued_at: instantString,
  started_at: instantString.nullable(),
  finished_at: instantString.nullable(),
  status: z.enum(REPORT_RUN_STATUSES),
  requested_exports: z.array(z.enum(REPORT_EXPORT_FORMATS)),
  row_count: z.int().nonnegative().nullable(),
  totals: z.record(z.string(), z.object({ value: z.string(), row_count: z.int().nonnegative() })).nullable(),
  kpis: z.record(z.string(), z.string()),
  error: z.string().nullable(),
  export_keys: z.record(z.string(), z.string()).nullable(),
  export_errors: z.record(z.string(), z.string()),
  trace_id: z.string().nullable(),
})
export type ReportRunRow = z.infer<typeof reportRunRowSchema>

export const reportRunResultRowSchema = z.object({
  _masked: z.record(z.string(), z.literal(true)).optional(),
}).catchall(z.unknown())
export type ReportRunResultRow = z.infer<typeof reportRunResultRowSchema>

export const reportRowsPageResponseSchema = z.strictObject({
  rows: z.array(reportRunResultRowSchema),
  page: z.int().positive(),
  size: z.int().positive(),
  total_row_count: z.int().nonnegative(),
  totals: z.record(z.string(), z.object({ value: z.string(), row_count: z.int().nonnegative() })),
})
export type ReportRowsPageResponse = z.infer<typeof reportRowsPageResponseSchema>

const intFromQuery = (value: unknown) =>
  typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value

/** `GET /report-runs/{id}/rows` paging parameters. */
export const reportRunRowsQuerySchema = z.strictObject({
  page: z.preprocess(intFromQuery, z.int().min(1).default(1)),
  size: z.preprocess(
    intFromQuery,
    z.int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
  ),
})
export type ReportRunRowsQuery = z.infer<typeof reportRunRowsQuerySchema>

export const reportPreviewRequestSchema = z.strictObject({
  root: z.string().min(1),
  definition: reportDefinitionSchema,
  params: z.record(z.string(), z.unknown()).default({}),
})
export type ReportPreviewRequest = z.infer<typeof reportPreviewRequestSchema>

export const reportRunEnqueueResponseSchema = z.strictObject({ run_id: id })
export type ReportRunEnqueueResponse = z.infer<typeof reportRunEnqueueResponseSchema>

export const reportRunHistoryResponseSchema = z.strictObject({
  rows: z.array(reportRunRowSchema),
  page: z.int().positive(),
  size: z.int().positive(),
  total_row_count: z.int().nonnegative(),
})
export type ReportRunHistoryResponse = z.infer<typeof reportRunHistoryResponseSchema>

export const reportPreviewResponseSchema = z.strictObject({
  rows: z.array(reportRunResultRowSchema).max(200),
  totals: z.record(z.string(), z.object({ value: z.string(), row_count: z.int().nonnegative() })),
  total_row_count: z.int().nonnegative(),
  unfiltered_row_count: z.int().nonnegative(),
})
export type ReportPreviewResponse = z.infer<typeof reportPreviewResponseSchema>

/** Fixed reports return their full runner result; authored previews keep the 200-row cap. */
export const fixedReportResultSchema = reportPreviewResponseSchema.extend({
  rows: z.array(reportRunResultRowSchema),
  kpis: z.record(z.string(), z.string()),
})
export type FixedReportResult = z.infer<typeof fixedReportResultSchema>

export const printTokenIssueResponseSchema = z.strictObject({
  token: z.string().min(1),
  expires_at: instantString,
})
export type PrintTokenIssueResponse = z.infer<typeof printTokenIssueResponseSchema>

export const REPORT_CADENCES = ['daily','weekly','monthly_on_close','monthly_on_day'] as const
export const reportScheduleRowSchema = z.strictObject({
  id,
  template_id: id,
  legal_entity_id: id,
  cadence: z.enum(REPORT_CADENCES),
  anchor_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/),
  anchor_day: z.int().min(1).max(28).nullable(),
  params: z.record(z.string(), z.unknown()),
  recipients: z.array(id),
  active: z.boolean(),
  next_run_at: instantString,
  last_run_id: id.nullable(),
  created_by: id,
  created_at: instantString,
  paused_by: id.nullable(),
})
export type ReportScheduleRow = z.infer<typeof reportScheduleRowSchema>

/** `GET /report-schedules` — the CONVENTIONS §4 list envelope (W3-1). */
export const reportSchedulesResponseSchema = z.strictObject({
  rows: z.array(reportScheduleRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type ReportSchedulesResponse = z.infer<typeof reportSchedulesResponseSchema>

export const reportScheduleRecipientOptionSchema = z.strictObject({
  user_account_id: id,
  display_name_ar: z.string().min(1),
})
export type ReportScheduleRecipientOption = z.infer<typeof reportScheduleRecipientOptionSchema>

export const reportScheduleRecipientsResponseSchema = z.strictObject({
  items: z.array(reportScheduleRecipientOptionSchema),
})
export type ReportScheduleRecipientsResponse = z.infer<typeof reportScheduleRecipientsResponseSchema>

export const reportScheduleRequestSchema = z.strictObject({
  template_id: id,
  cadence: z.enum(REPORT_CADENCES),
  anchor_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/),
  anchor_day: z.int().min(1).max(28).optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  recipients: z.array(id).min(1),
}).superRefine((schedule, ctx) => {
  if (schedule.cadence === 'monthly_on_day' && schedule.anchor_day === undefined) {
    ctx.addIssue({ code: 'custom', path: ['anchor_day'], message: 'monthly_on_day requires anchor_day' })
  }
  if (schedule.cadence !== 'monthly_on_day' && schedule.anchor_day !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['anchor_day'], message: 'anchor_day is only valid for monthly_on_day' })
  }
})
export type ReportScheduleRequest = z.infer<typeof reportScheduleRequestSchema>

export const reportRunProgressEventSchema = z.strictObject({
  kind: z.literal('report_run_progress'),
  run_id: id,
  phase: z.string().min(1),
  rows_done: z.int().nonnegative(),
  status: z.enum(REPORT_RUN_STATUSES),
  recipient_user_id: id,
})
export type ReportRunProgressEvent = z.infer<typeof reportRunProgressEventSchema>

export const reportPeriodRefSchema = periodString
