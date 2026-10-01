import { z } from 'zod'
import { id } from '../common.js'

export const TIMESHEET_IMPORT_FIELDS = [
  'employee_number',
  'date',
  'in',
  'out',
  'hours',
  'reason_code',
  'note',
] as const
export type TimesheetImportField = (typeof TIMESHEET_IMPORT_FIELDS)[number]

export const TIMESHEET_IMPORT_STATUSES = ['preview', 'confirming', 'confirmed', 'expired'] as const
export const TIMESHEET_ROW_VERDICTS = ['create', 'update', 'unchanged', 'reject'] as const
export const TIMESHEET_ROW_CODES = [
  'unknown_employee',
  'ambiguous_employee',
  'no_effective_contract',
  'multiple_contracts',
  'out_of_scope',
  'period_proposed',
  'period_closed',
  'invalid_date',
  'invalid_time',
  'invalid_hours',
  'overlap',
  'person_day_over_24h',
  'duplicate_row',
  'reason_invalid',
  'device_attendance_exists',
  'adjust_permission',
] as const
export const TIMESHEET_ROW_OUTCOMES = ['created', 'updated', 'unchanged', 'rejected', 'failed'] as const
export type TimesheetImportStatus = (typeof TIMESHEET_IMPORT_STATUSES)[number]
export type TimesheetRowVerdict = (typeof TIMESHEET_ROW_VERDICTS)[number]
export type TimesheetRowCode = (typeof TIMESHEET_ROW_CODES)[number]
export type TimesheetRowOutcome = (typeof TIMESHEET_ROW_OUTCOMES)[number]

export const timesheetImportField = z.enum(TIMESHEET_IMPORT_FIELDS)
export const timesheetRowVerdict = z.enum(TIMESHEET_ROW_VERDICTS)
export const timesheetRowCode = z.enum(TIMESHEET_ROW_CODES)
export const timesheetRowOutcome = z.enum(TIMESHEET_ROW_OUTCOMES)

/** Text fields beside the required multipart `file` part. */
export const uploadTimesheetImportSchema = z.strictObject({
  default_reason_code_id: id,
  default_note: z.string().trim().max(2000).optional(),
})
export type UploadTimesheetImportInput = z.infer<typeof uploadTimesheetImportSchema>

/** The operator's header → field choices. One header cannot feed two fields. */
export const timesheetImportMappingSchema = z
  .record(z.string().min(1), timesheetImportField)
  .refine((mapping) => new Set(Object.values(mapping)).size === Object.values(mapping).length, {
    message: 'each field can be mapped from at most one header',
  })
export const mapTimesheetImportSchema = z.strictObject({ mapping: timesheetImportMappingSchema })
export type MapTimesheetImportInput = z.infer<typeof mapTimesheetImportSchema>

export const timesheetImportHeaderSchema = z.object({
  id,
  file_name: z.string(),
  status: z.enum(TIMESHEET_IMPORT_STATUSES),
  headers: z.array(z.string()),
  suggested_mapping: timesheetImportMappingSchema,
  row_count: z.int().nonnegative(),
  expires_at: z.string(),
})
export type TimesheetImportHeader = z.infer<typeof timesheetImportHeaderSchema>

export const timesheetImportCountsSchema = z.object({
  rows: z.int().nonnegative(),
  create: z.int().nonnegative(),
  update: z.int().nonnegative(),
  unchanged: z.int().nonnegative(),
  reject: z.int().nonnegative(),
  created: z.int().nonnegative().optional(),
  updated: z.int().nonnegative().optional(),
  rejected: z.int().nonnegative().optional(),
  failed: z.int().nonnegative().optional(),
})
export type TimesheetImportCounts = z.infer<typeof timesheetImportCountsSchema>

export const timesheetImportPreviewRowSchema = z.object({
  row_no: z.int().positive(),
  employee_number: z.string().nullable(),
  employee_name: z.string().nullable(),
  entry_date: z.string().nullable(),
  proposed: z.object({
    in_at: z.string().nullable(),
    out_at: z.string().nullable(),
    seconds: z.int().nonnegative().nullable(),
  }),
  existing: z.object({
    id,
    source: z.string(),
    in_at: z.string().nullable(),
    out_at: z.string().nullable(),
    seconds: z.int().nonnegative(),
  }).nullable(),
  verdict: timesheetRowVerdict,
  error_codes: z.array(timesheetRowCode),
  error_message_ar: z.string().nullable(),
})
export type TimesheetImportPreviewRow = z.infer<typeof timesheetImportPreviewRowSchema>

export const timesheetImportPreviewSchema = z.object({
  id,
  status: z.enum(TIMESHEET_IMPORT_STATUSES),
  counts: timesheetImportCountsSchema,
  rows: z.array(timesheetImportPreviewRowSchema),
})
export type TimesheetImportPreview = z.infer<typeof timesheetImportPreviewSchema>

export const timesheetImportResultRowSchema = z.object({
  row_no: z.int().positive(),
  outcome: timesheetRowOutcome,
  code: timesheetRowCode.nullable(),
  attendance_record_id: id.nullable(),
  entry_date: z.string().nullable(),
})
export type TimesheetImportResultRow = z.infer<typeof timesheetImportResultRowSchema>

export const timesheetImportResultSchema = z.object({
  id,
  status: z.enum(TIMESHEET_IMPORT_STATUSES),
  counts: z.object({
    created: z.int().nonnegative(),
    updated: z.int().nonnegative(),
    unchanged: z.int().nonnegative(),
    rejected: z.int().nonnegative(),
    failed: z.int().nonnegative(),
  }),
  rows: z.array(timesheetImportResultRowSchema),
})
export type TimesheetImportResult = z.infer<typeof timesheetImportResultSchema>
