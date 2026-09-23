import type { ImportTemplateMapping, ImportTemplateRow, ImportTemplateStateMapping, ImportTemplateVersionRow } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'

type Queryable = { query: Tx['query'] }

export type TemplateDbRow = ImportTemplateRow & {
  template_status: ImportTemplateRow['status']
}

export type TemplateVersionDbRow = Omit<ImportTemplateVersionRow, 'created_at'> & {
  template_name: string
  template_is_system: boolean
  template_status: ImportTemplateRow['status']
  template_legal_entity_id: string | null
  created_at: Date
}

export const TEMPLATE_SELECT = `
  t.id, t.legal_entity_id, t.name, t.is_system, t.status,
  t.created_by, t.created_at,
  t.updated_by, t.updated_at,
  t.archived_by, t.archived_at,
  v.id AS version_id, v.template_id, v.version_no, v.reader_mode,
  v.source_kind, v.file_type, v.delimiter, v.has_header, v.header_row,
  v.sheet_name, v.sheet_index, v.date_format, v.time_format, v.datetime_format,
  v.mappings, v.state_mapping,
  v.created_by AS version_created_by, v.created_at AS version_created_at`

type TemplateSelectRow = {
  id: string
  legal_entity_id: string | null
  name: string
  is_system: boolean
  status: ImportTemplateRow['status']
  created_by: string | null
  created_at: Date
  updated_by: string | null
  updated_at: Date
  archived_by: string | null
  archived_at: Date | null
  version_id: string
  template_id: string
  version_no: number
  reader_mode: ImportTemplateVersionRow['reader_mode']
  source_kind: ImportTemplateVersionRow['source_kind']
  file_type: ImportTemplateVersionRow['file_type']
  delimiter: ImportTemplateVersionRow['delimiter']
  has_header: boolean
  header_row: number
  sheet_name: string | null
  sheet_index: number | null
  date_format: string | null
  time_format: string | null
  datetime_format: string | null
  mappings: unknown
  state_mapping: unknown
  version_created_by: string | null
  version_created_at: Date
}

function isoInstant(value: Date): string {
  return value.toISOString()
}

function arrayValue<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function mapTemplateRow(row: TemplateSelectRow): ImportTemplateRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    name: row.name,
    is_system: row.is_system,
    status: row.status,
    created_by: row.created_by,
    created_at: isoInstant(row.created_at),
    updated_by: row.updated_by,
    updated_at: isoInstant(row.updated_at),
    archived_by: row.archived_by,
    archived_at: row.archived_at ? isoInstant(row.archived_at) : null,
    current_version: {
      id: row.version_id,
      template_id: row.template_id,
      version_no: row.version_no,
      reader_mode: row.reader_mode,
      source_kind: row.source_kind,
      file_type: row.file_type,
      delimiter: row.delimiter,
      has_header: row.has_header,
      header_row: row.header_row,
      sheet_name: row.sheet_name,
      sheet_index: row.sheet_index,
      date_format: row.date_format as ImportTemplateVersionRow['date_format'],
      time_format: row.time_format as ImportTemplateVersionRow['time_format'],
      datetime_format: row.datetime_format,
      mappings: arrayValue<ImportTemplateMapping>(row.mappings),
      state_mapping: arrayValue<ImportTemplateStateMapping>(row.state_mapping),
      created_by: row.version_created_by,
      created_at: isoInstant(row.version_created_at),
    },
  }
}

export function mapTemplateVersionRow(row: TemplateVersionDbRow): ImportTemplateVersionRow {
  return {
    id: row.id,
    template_id: row.template_id,
    version_no: row.version_no,
    reader_mode: row.reader_mode,
    source_kind: row.source_kind,
    file_type: row.file_type,
    delimiter: row.delimiter,
    has_header: row.has_header,
    header_row: row.header_row,
    sheet_name: row.sheet_name,
    sheet_index: row.sheet_index,
    date_format: row.date_format,
    time_format: row.time_format,
    datetime_format: row.datetime_format,
    mappings: arrayValue<ImportTemplateMapping>(row.mappings),
    state_mapping: arrayValue<ImportTemplateStateMapping>(row.state_mapping),
    created_by: row.created_by,
      created_at: isoInstant(row.created_at),
  }
}

export async function readTemplate(
  pool: Queryable,
  id: string,
  legalEntityId: string,
  includeArchived = true,
): Promise<ImportTemplateRow | null> {
  const statusPredicate = includeArchived ? '' : `AND t.status = 'active'`
  const { rows } = await pool.query<TemplateSelectRow>(
    `SELECT ${TEMPLATE_SELECT}
       FROM attendance_import_template t
       JOIN attendance_import_template_version v ON v.id = t.current_version_id
      WHERE t.id = $1
        AND (t.legal_entity_id = $2 OR t.legal_entity_id IS NULL)
        ${statusPredicate}`,
    [id, legalEntityId],
  )
  const row = rows[0]
  return row ? mapTemplateRow(row) : null
}

export async function readTemplates(
  pool: Queryable,
  legalEntityId: string,
  includeArchived: boolean,
): Promise<ImportTemplateRow[]> {
  const statusPredicate = includeArchived ? '' : `AND t.status = 'active'`
  const { rows } = await pool.query<TemplateSelectRow>(
    `SELECT ${TEMPLATE_SELECT}
       FROM attendance_import_template t
       JOIN attendance_import_template_version v ON v.id = t.current_version_id
      WHERE (t.legal_entity_id = $1 OR t.legal_entity_id IS NULL)
        ${statusPredicate}
      ORDER BY t.is_system DESC, t.name ASC, t.id ASC`,
    [legalEntityId],
  )
  return rows.map(mapTemplateRow)
}

export async function readTemplateVersion(
  pool: Queryable,
  versionId: string,
  legalEntityId: string,
): Promise<ImportTemplateVersionRow | null> {
  const { rows } = await pool.query<TemplateVersionDbRow>(
    `SELECT v.id, v.template_id, v.version_no, v.reader_mode, v.source_kind,
            v.file_type, v.delimiter, v.has_header, v.header_row,
            v.sheet_name, v.sheet_index, v.date_format, v.time_format,
            v.datetime_format, v.mappings, v.state_mapping,
            v.created_by, v.created_at,
            t.name AS template_name, t.is_system AS template_is_system,
            t.status AS template_status, t.legal_entity_id AS template_legal_entity_id
       FROM attendance_import_template_version v
       JOIN attendance_import_template t ON t.id = v.template_id
      WHERE v.id = $1
        AND (t.legal_entity_id = $2 OR t.legal_entity_id IS NULL)`,
    [versionId, legalEntityId],
  )
  const row = rows[0]
  return row ? mapTemplateVersionRow(row) : null
}
