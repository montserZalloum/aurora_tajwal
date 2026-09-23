import { z } from 'zod'
import { id, reasonText } from '../common.js'
import type { ImportSourceKind, PunchState } from './enums.js'

export const IMPORT_TEMPLATE_FILE_TYPES = ['csv', 'xls', 'xlsx'] as const
export type ImportTemplateFileType = (typeof IMPORT_TEMPLATE_FILE_TYPES)[number]

export const IMPORT_TEMPLATE_DELIMITERS = [',', ';', '\t', '|'] as const
export type ImportTemplateDelimiter = (typeof IMPORT_TEMPLATE_DELIMITERS)[number]

export const IMPORT_TEMPLATE_READER_MODES = [
  'biotime',
  'biotime_csv',
  'filo',
  'generic',
] as const
export type ImportTemplateReaderMode = (typeof IMPORT_TEMPLATE_READER_MODES)[number]

export const IMPORT_TEMPLATE_DATE_FORMATS = [
  'yyyy-MM-dd',
  'dd/MM/yyyy',
  'MM/dd/yyyy',
  'yyyy/MM/dd',
  'dd-MM-yyyy',
] as const
export const IMPORT_TEMPLATE_TIME_FORMATS = ['HH:mm', 'HH:mm:ss', 'hh:mm a'] as const
export type ImportTemplateDateFormat = (typeof IMPORT_TEMPLATE_DATE_FORMATS)[number]
export type ImportTemplateTimeFormat = (typeof IMPORT_TEMPLATE_TIME_FORMATS)[number]

export const IMPORT_TEMPLATE_TARGET_FIELDS = [
  'raw_badge',
  'punch_datetime',
  'punch_date',
  'punch_time',
  'punch_state',
  'device_serial',
  'device_name',
  'work_code',
  'work_code_alias',
  'temperature',
  'mask',
  'employee_name',
  'employee_number',
  'department',
  'department_code',
] as const
export type ImportTemplateTargetField = (typeof IMPORT_TEMPLATE_TARGET_FIELDS)[number]

export const IMPORT_TEMPLATE_TARGET_LABEL_AR: Record<ImportTemplateTargetField, string> = {
  raw_badge: 'معرّف البطاقة',
  punch_datetime: 'تاريخ ووقت البصمة',
  punch_date: 'تاريخ البصمة',
  punch_time: 'وقت البصمة',
  punch_state: 'حالة البصمة',
  device_serial: 'الرقم التسلسلي للجهاز',
  device_name: 'اسم الجهاز',
  work_code: 'رمز العمل',
  work_code_alias: 'اسم رمز العمل',
  temperature: 'درجة الحرارة',
  mask: 'حالة الكمامة',
  employee_name: 'اسم الموظف — بيانات مرجعية فقط',
  employee_number: 'رقم الموظف — بيانات مرجعية فقط',
  department: 'القسم — بيانات مرجعية فقط',
  department_code: 'رمز القسم — بيانات مرجعية فقط',
}

const mappingSchema = z.strictObject({
  source_column: z.string().trim().min(1),
  target_field: z.enum(IMPORT_TEMPLATE_TARGET_FIELDS),
})

const stateMappingSchema = z.strictObject({
  source_value: z.string().trim().min(1),
  target_state: z.enum(['check_in', 'check_out']),
})

const templateShape = {
  name: z.string().trim().min(1).max(160),
  file_type: z.enum(IMPORT_TEMPLATE_FILE_TYPES),
  delimiter: z.enum(IMPORT_TEMPLATE_DELIMITERS).optional(),
  has_header: z.boolean(),
  header_row: z.number().int().min(1).max(100).default(1),
  sheet_name: z.string().trim().min(1).max(160).optional(),
  sheet_index: z.number().int().min(0).max(1000).optional(),
  date_format: z.enum(IMPORT_TEMPLATE_DATE_FORMATS).optional(),
  time_format: z.enum(IMPORT_TEMPLATE_TIME_FORMATS).optional(),
  datetime_format: z.enum([
    'yyyy-MM-dd HH:mm',
    'yyyy-MM-dd HH:mm:ss',
    'dd/MM/yyyy HH:mm',
    'dd/MM/yyyy HH:mm:ss',
    'MM/dd/yyyy HH:mm',
    'MM/dd/yyyy HH:mm:ss',
    'yyyy/MM/dd HH:mm',
    'yyyy/MM/dd HH:mm:ss',
    'dd-MM-yyyy HH:mm',
    'dd-MM-yyyy HH:mm:ss',
    'yyyy-MM-dd hh:mm a',
    'dd/MM/yyyy hh:mm a',
  ]).optional(),
  mappings: z.array(mappingSchema).min(1).max(64),
  state_mapping: z.array(stateMappingSchema).min(1).max(64),
}

const validMappingSet = (value: { mappings: Array<{ target_field: ImportTemplateTargetField }> }, ctx: z.RefinementCtx) => {
  const targets = new Set(value.mappings.map((mapping) => mapping.target_field))
  if (!targets.has('raw_badge')) {
    ctx.addIssue({ code: 'custom', path: ['mappings'], message: 'raw_badge is required' })
  }
  if (!targets.has('punch_datetime') && !(targets.has('punch_date') && targets.has('punch_time'))) {
    ctx.addIssue({ code: 'custom', path: ['mappings'], message: 'punch datetime or date and time are required' })
  }
  if (targets.has('punch_datetime') && (targets.has('punch_date') || targets.has('punch_time'))) {
    ctx.addIssue({ code: 'custom', path: ['mappings'], message: 'combined and separate punch time mappings cannot be mixed' })
  }
  if (!targets.has('punch_state')) {
    ctx.addIssue({ code: 'custom', path: ['mappings'], message: 'punch_state is required' })
  }
}

export const createImportTemplateSchema = z
  .strictObject(templateShape)
  .superRefine((value, ctx) => {
    if (value.file_type === 'csv' && value.delimiter === undefined) {
      ctx.addIssue({ code: 'custom', path: ['delimiter'], message: 'CSV templates require a delimiter' })
    }
    if (value.file_type !== 'csv' && value.delimiter !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['delimiter'], message: 'only CSV templates may specify a delimiter' })
    }
    if (value.sheet_name !== undefined && value.sheet_index !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['sheet_name'], message: 'sheet_name and sheet_index are mutually exclusive' })
    }
    if (value.datetime_format === undefined && value.date_format === undefined && value.time_format === undefined) {
      ctx.addIssue({ code: 'custom', path: ['datetime_format'], message: 'a date/time format is required' })
    }
    validMappingSet(value, ctx)
  })
export type CreateImportTemplateInput = z.infer<typeof createImportTemplateSchema>

export const updateImportTemplateSchema = z
  .strictObject({
    name: templateShape.name.optional(),
    file_type: templateShape.file_type.optional(),
    delimiter: templateShape.delimiter,
    has_header: templateShape.has_header.optional(),
    header_row: templateShape.header_row.optional(),
    sheet_name: templateShape.sheet_name,
    sheet_index: templateShape.sheet_index,
    date_format: templateShape.date_format,
    time_format: templateShape.time_format,
    datetime_format: templateShape.datetime_format,
    mappings: templateShape.mappings.optional(),
    state_mapping: templateShape.state_mapping.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.sheet_name !== undefined && value.sheet_index !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['sheet_name'], message: 'sheet_name and sheet_index are mutually exclusive' })
    }
  })
export type UpdateImportTemplateInput = z.infer<typeof updateImportTemplateSchema>

export const listImportTemplatesQuerySchema = z.strictObject({
  include_archived: z.coerce.boolean().optional(),
})
export type ListImportTemplatesQuery = z.infer<typeof listImportTemplatesQuerySchema>

export const archiveImportTemplateSchema = z.strictObject({
  reason: reasonText.optional(),
})
export type ArchiveImportTemplateInput = z.infer<typeof archiveImportTemplateSchema>

export const createImportPreviewSchema = z.strictObject({
  template_id: id,
  device_id: id.optional(),
  site_id: id.optional(),
})
export type CreateImportPreviewInput = z.infer<typeof createImportPreviewSchema>

const multipartBoolean = z.union([z.boolean(), z.enum(['true', 'false'])]).transform((value) => value === true || value === 'true')

export const inspectImportTemplateSampleSchema = z
  .strictObject({
    file_type: z.enum(IMPORT_TEMPLATE_FILE_TYPES),
    delimiter: z.enum(IMPORT_TEMPLATE_DELIMITERS).optional(),
    has_header: multipartBoolean,
    header_row: z.coerce.number().int().min(1).max(100).default(1),
    sheet_name: z.string().trim().min(1).max(160).optional(),
    sheet_index: z.coerce.number().int().min(0).max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.file_type === 'csv' && value.delimiter === undefined) {
      ctx.addIssue({ code: 'custom', path: ['delimiter'], message: 'CSV samples require a delimiter' })
    }
    if (value.file_type !== 'csv' && value.delimiter !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['delimiter'], message: 'only CSV samples may specify a delimiter' })
    }
    if (value.sheet_name !== undefined && value.sheet_index !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['sheet_name'], message: 'sheet_name and sheet_index are mutually exclusive' })
    }
  })
export type InspectImportTemplateSampleInput = z.infer<typeof inspectImportTemplateSampleSchema>

export type ImportTemplateSampleInspection = {
  sheet_name: string | null
  columns: Array<{ source_column: string; sample_values: string[] }>
  rows: Array<Record<string, string>>
}

export type ImportTemplateMapping = z.infer<typeof mappingSchema>
export type ImportTemplateStateMapping = z.infer<typeof stateMappingSchema>

export type ImportTemplateVersionRow = {
  id: string
  template_id: string
  version_no: number
  reader_mode: ImportTemplateReaderMode
  source_kind: ImportSourceKind
  file_type: ImportTemplateFileType
  delimiter: ImportTemplateDelimiter | null
  has_header: boolean
  header_row: number
  sheet_name: string | null
  sheet_index: number | null
  date_format: ImportTemplateDateFormat | null
  time_format: ImportTemplateTimeFormat | null
  datetime_format: string | null
  mappings: ImportTemplateMapping[]
  state_mapping: ImportTemplateStateMapping[]
  created_by: string | null
  created_at: string
}

export type ImportTemplateRow = {
  id: string
  legal_entity_id: string | null
  name: string
  is_system: boolean
  status: 'active' | 'archived'
  created_by: string | null
  created_at: string
  updated_by: string | null
  updated_at: string
  archived_by: string | null
  archived_at: string | null
  current_version: ImportTemplateVersionRow
}

export type ImportTemplateListResponse = {
  rows: ImportTemplateRow[]
  total_row_count: number
}

export type ImportTemplatePreviewError = {
  code:
    | 'required_column_missing'
    | 'required_value_missing'
    | 'date_parse_error'
    | 'state_unknown'
    | 'file_type_mismatch'
    | 'sheet_not_found'
    | 'template_structure_mismatch'
    | 'device_required'
    | 'device_not_found'
    | 'site_not_found'
    | 'unknown_column'
  message_ar: string
  message_en: string
  source_row_no?: number
  source_column?: string
  target_field?: ImportTemplateTargetField
}

export type ImportTemplatePreviewColumn = {
  source_column: string
  mapped_target: ImportTemplateTargetField | null
  mapped_target_label_ar: string | null
  sample_values: string[]
  unmapped: boolean
}

export type ImportTemplatePreviewRow = {
  source_row_no: number
  source: Record<string, string>
  mapped: {
    raw_badge: string | null
    punched_at_local: string | null
    punch_state: PunchState | null
    device_serial: string | null
    site_id: string | null
  }
  valid: boolean
  errors: ImportTemplatePreviewError[]
}

export type ImportTemplatePreviewSummary = {
  rows: number
  valid: number
  invalid: number
  missing_required_fields: number
  unknown_or_unmapped_columns: number
  parse_errors: number
  warnings: string[]
  errors: ImportTemplatePreviewError[]
  can_confirm: boolean
}

export type ImportPreviewRow = {
  id: string
  legal_entity_id: string
  template_id: string
  template_version_id: string
  source_file_name: string
  source_file_key: string
  checksum: string
  device_id: string | null
  site_id: string | null
  status: 'ready' | 'confirmed' | 'expired'
  expires_at: string
  created_by: string
  created_at: string
  confirmed_batch_id: string | null
  duplicate_of_batch_id: string | null
  columns: ImportTemplatePreviewColumn[]
  preview_rows: ImportTemplatePreviewRow[]
  summary: ImportTemplatePreviewSummary
}

export const IMPORT_TEMPLATE_DATE_FORMAT_SET = new Set(IMPORT_TEMPLATE_DATE_FORMATS)
export const IMPORT_TEMPLATE_TIME_FORMAT_SET = new Set(IMPORT_TEMPLATE_TIME_FORMATS)

export const IMPORT_TEMPLATE_PUNCH_STATE_SET = new Set<PunchState>(['check_in', 'check_out'])
