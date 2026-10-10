import { z } from 'zod'
import { id } from '../common.js'

/**
 * The fields a timesheet header may be mapped to (PD-673 R11, study §14).
 *
 * **`hours` IS GONE, AND ITS ABSENCE IS THE RULE.** D6: «the future timesheet import does not
 * accept hours-only attendance». An hour total cannot say WHEN anybody was there, and a total
 * accepted here becomes an attendance record whose times are a fiction — the exact thing R4
 * bans. A file that carries only hours is refused at the mapping with the Arabic that names the
 * fix, not silently imported as zeroes.
 *
 * `out_date` and `ends_next_day` are the two spellings of «this segment crosses midnight»
 * (R1). `ends_next_day` is the R1 flag proper and the only way to spell 24 h; `out_date` is
 * the shape a real export has, where the OUT sits in its own date column. Either one states
 * the same fact, so both are mapped rather than one being guessed at from the other's absence.
 */
export const TIMESHEET_IMPORT_FIELDS = [
  'employee_number',
  'date',
  'in',
  'out',
  'out_date',
  'ends_next_day',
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
  'reason_ambiguous',
  'device_attendance_exists',
  'daily_sheet_immutable',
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
