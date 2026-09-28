import * as XLSX from 'xlsx'
import type {
  ImportTemplateSampleInspection,
  ImportTemplateDelimiter,
  ImportTemplateMapping,
  ImportTemplatePreviewColumn,
  ImportTemplatePreviewError,
  ImportTemplatePreviewRow,
  ImportTemplateReaderMode,
  ImportTemplateTargetField,
  ImportTemplateVersionRow,
  ImportTemplateFileType,
  InspectImportTemplateSampleInput,
  PunchRow,
} from '@tajwal/contracts'
import { IMPORT_TEMPLATE_TARGET_LABEL_AR } from '@tajwal/contracts'
import { BIOTIME_COLUMNS, parseBioTimeText, type ParsedFile } from './biotime-export.parser.js'
import { parseCsvUpload } from './csv-upload.parser.js'
import { FILO_HEADER, parseFiloXlsFile } from './filo-xls.parser.js'
import { isOoxmlWorkbook, parseBioTimeWorkbook } from './biotime-export-xlsx.reader.js'

type RawCell = { display: string; raw: unknown }
type TabularRow = { row_no: number; cells: RawCell[] }
type TabularFile = { rows: TabularRow[]; physical_rows: number; sheet_name: string | null }

export type TemplateReadResult = {
  parsed: ParsedFile
  columns: ImportTemplatePreviewColumn[]
  preview_rows: ImportTemplatePreviewRow[]
  errors: ImportTemplatePreviewError[]
}

const EMPTY_RESULT = (): ParsedFile => ({
  result: { rows: [], declared_window: null, warnings: [] },
  physical_rows: 0,
  batch_error: null,
})

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function fileExtension(name: string): string {
  const match = /\.([^.]+)$/.exec(name.toLocaleLowerCase())
  return match?.[1] ?? ''
}

function contentType(fileType: ImportTemplateFileType): string {
  if (fileType === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (fileType === 'xls') return 'application/vnd.ms-excel'
  return 'text/csv'
}

function structuralError(
  code: ImportTemplatePreviewError['code'],
  messageAr: string,
  messageEn: string,
  sourceColumn?: string,
): ImportTemplatePreviewError {
  return {
    code,
    message_ar: messageAr,
    message_en: messageEn,
    ...(sourceColumn === undefined ? {} : { source_column: sourceColumn }),
  }
}

function emptyParsed(batchError: string | null, physicalRows = 0): ParsedFile {
  return {
    ...EMPTY_RESULT(),
    physical_rows: physicalRows,
    batch_error: batchError,
  }
}

function parseDelimited(bytes: Uint8Array | Buffer, delimiter: ImportTemplateDelimiter): TabularFile {
  const source = Buffer.from(bytes).toString('utf8')
  const rows: TabularRow[] = []
  let cells: RawCell[] = []
  let current = ''
  let inQuotes = false
  let rowNo = 1
  let cellRawStart = ''

  const pushCell = () => {
    cells.push({ display: current, raw: cellRawStart === '' ? current : cellRawStart })
    current = ''
    cellRawStart = ''
  }
  const pushRow = () => {
    pushCell()
    rows.push({ row_no: rowNo, cells })
    cells = []
    rowNo += 1
  }

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] as string
    if (inQuotes) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          current += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        current += character
      }
      continue
    }
    if (character === '"' && current === '') {
      inQuotes = true
      continue
    }
    if (character === delimiter) {
      pushCell()
      continue
    }
    if (character === '\n') {
      pushRow()
      continue
    }
    if (character === '\r') continue
    current += character
    cellRawStart += character
  }
  if (current !== '' || cells.length > 0 || source.length > 0) pushRow()
  return { rows, physical_rows: rows.length, sheet_name: null }
}

function parseWorkbook(bytes: Uint8Array | Buffer, version: Pick<ImportTemplateVersionRow, 'sheet_name' | 'sheet_index'>): TabularFile | ImportTemplatePreviewError {
  let workbook: XLSX.WorkBook
  try {
    workbook = XLSX.read(Buffer.from(bytes), { type: 'buffer', cellDates: false, cellText: true, raw: false })
  } catch {
    return structuralError(
      'template_structure_mismatch',
      'الملف لا يطابق القالب المختار',
      'The workbook could not be read with the selected template.',
    )
  }
  const sheetName = version.sheet_name ?? workbook.SheetNames[version.sheet_index ?? 0]
  if (!sheetName || !workbook.SheetNames.includes(sheetName)) {
    return structuralError(
      'sheet_not_found',
      'ورقة العمل المطلوبة غير موجودة في الملف',
      `The workbook does not contain the selected sheet '${version.sheet_name ?? version.sheet_index ?? 0}'.`,
    )
  }
  const sheet = workbook.Sheets[sheetName]
  if (!sheet?.['!ref']) {
    return structuralError('template_structure_mismatch', 'الملف لا يطابق القالب المختار', `The sheet '${sheetName}' is empty.`)
  }
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const rows: TabularRow[] = []
  for (let row = range.s.r; row <= range.e.r; row += 1) {
    const cells: RawCell[] = []
    for (let column = range.s.c; column <= range.e.c; column += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })] as XLSX.CellObject | undefined
      const display = text(cell?.w ?? cell?.v)
      cells.push({ display, raw: cell?.v ?? display })
    }
    rows.push({ row_no: row + 1, cells })
  }
  return { rows, physical_rows: rows.length, sheet_name: sheetName }
}

/** Raw cells from the same CSV/XLSX readers used by attendance import templates. */
export type TimesheetTabularFile = {
  headers: string[]
  rows: Array<{ row_no: number; cells: Array<{ display: string; raw: unknown }> }>
  sheet_name: string | null
}

export function readTimesheetTabularFile(
  bytes: Uint8Array | Buffer,
  fileName: string,
): TimesheetTabularFile | ImportTemplatePreviewError {
  const extension = fileExtension(fileName)
  if (extension !== 'csv' && extension !== 'xlsx') {
    return structuralError('file_type_mismatch', 'ارفع ملف CSV أو Excel بصيغة XLSX', 'timesheet files must be .csv or .xlsx', fileName)
  }
  const parsed = extension === 'csv'
    ? parseDelimited(bytes, ',')
    : parseWorkbook(bytes, { sheet_name: null, sheet_index: 0 })
  if ('code' in parsed) return parsed
  const header = parsed.rows[0]
  return {
    headers: (header?.cells ?? []).map((cell, index) => text(cell.display) || `العمود ${index + 1}`),
    rows: parsed.rows.slice(1).filter((row) => !isBlankRow(row)),
    sheet_name: parsed.sheet_name,
  }
}

function isBlankRow(row: TabularRow): boolean {
  return row.cells.every((cell) => text(cell.display) === '')
}

function sourceColumns(rows: TabularRow[], version: Pick<ImportTemplateVersionRow, 'has_header' | 'header_row'>): { labels: string[]; data: TabularRow[]; headerRowNo: number | null } | ImportTemplatePreviewError {
  const headerIndex = version.has_header ? version.header_row - 1 : -1
  if (version.has_header && !rows[headerIndex]) {
    return structuralError(
      'template_structure_mismatch',
      'صف العناوين غير موجود في الملف',
      `The configured header row ${version.header_row} is not present.`,
    )
  }
  const width = Math.max(0, ...rows.map((row) => row.cells.length))
  const header = version.has_header ? rows[headerIndex as number]!.cells : []
  const labels = Array.from({ length: width }, (_, index) => {
    const value = version.has_header ? text(header[index]?.display) : ''
    return value === '' ? `العمود ${index + 1}` : value
  })
  const dataStart = version.has_header ? headerIndex + 1 : 0
  return {
    labels,
    data: rows.slice(dataStart).filter((row) => !isBlankRow(row)),
    headerRowNo: version.has_header ? version.header_row : null,
  }
}

export function inspectTemplateSample(
  bytes: Uint8Array | Buffer,
  fileName: string,
  input: InspectImportTemplateSampleInput,
): ImportTemplateSampleInspection | ImportTemplatePreviewError {
  const extension = fileExtension(fileName)
  if (extension !== input.file_type) {
    return structuralError(
      'file_type_mismatch',
      'نوع الملف لا يطابق نوع القالب المختار',
      `The sample file extension '.${extension || 'unknown'}' does not match '.${input.file_type}'.`,
      fileName,
    )
  }
  const version = {
    file_type: input.file_type,
    delimiter: input.delimiter ?? null,
    has_header: input.has_header,
    header_row: input.header_row,
    sheet_name: input.sheet_name ?? null,
    sheet_index: input.sheet_index ?? null,
  }
  const tabular = input.file_type === 'csv'
    ? parseDelimited(bytes, input.delimiter ?? ',')
    : parseWorkbook(bytes, version)
  if ('code' in tabular) return tabular
  const sources = sourceColumns(tabular.rows, version)
  if ('code' in sources) return sources
  const sampleRows = sources.data.slice(0, 5).map((row) => Object.fromEntries(
    sources.labels.map((label, index) => [label, text(row.cells[index]?.display)]),
  ))
  return {
    sheet_name: tabular.sheet_name,
    columns: sources.labels.map((sourceColumn, index) => ({
      source_column: sourceColumn,
      sample_values: sources.data.slice(0, 5)
        .map((row) => text(row.cells[index]?.display))
        .filter((value) => value !== ''),
    })),
    rows: sampleRows,
  }
}

function mappingForColumns(
  labels: string[],
  mappings: readonly ImportTemplateMapping[],
): { byTarget: Map<ImportTemplateTargetField, number>; columns: ImportTemplatePreviewColumn[]; errors: ImportTemplatePreviewError[] } {
  const indexes = new Map<string, number>()
  labels.forEach((label, index) => indexes.set(normalize(label), index))
  const byTarget = new Map<ImportTemplateTargetField, number>()
  const errors: ImportTemplatePreviewError[] = []
  for (const mapping of mappings) {
    const index = indexes.get(normalize(mapping.source_column))
    if (index === undefined) {
      const required = mapping.target_field === 'raw_badge' || mapping.target_field === 'punch_datetime' || mapping.target_field === 'punch_date' || mapping.target_field === 'punch_time' || mapping.target_field === 'punch_state'
      errors.push(
        structuralError(
          required ? 'required_column_missing' : 'unknown_column',
          required ? `عمود ${IMPORT_TEMPLATE_TARGET_LABEL_AR[mapping.target_field]} غير موجود` : `العمود ${mapping.source_column} غير موجود في الملف`,
          required ? `The required source column '${mapping.source_column}' is missing.` : `The optional source column '${mapping.source_column}' is missing.`,
          mapping.source_column,
        ),
      )
      continue
    }
    if (!byTarget.has(mapping.target_field)) byTarget.set(mapping.target_field, index)
  }
  const columns = labels.map((label) => {
    const mapping = mappings.find((candidate) => normalize(candidate.source_column) === normalize(label))
    const target = mapping?.target_field ?? null
    return {
      source_column: label,
      mapped_target: target,
      mapped_target_label_ar: target ? IMPORT_TEMPLATE_TARGET_LABEL_AR[target] : null,
      sample_values: [],
      unmapped: target === null,
    }
  })
  return { byTarget, columns, errors }
}

function validGregorianDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= (days[month - 1] ?? 0)
}

function isoDate(year: number, month: number, day: number): string | null {
  if (!validGregorianDate(year, month, day)) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function parseExcelSerial(raw: unknown, dateOnly: boolean): string | null {
  const numeric = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isFinite(numeric) || numeric < 1 || numeric > 80000) return null
  const milliseconds = Math.round((numeric - 25569) * 86_400_000)
  const value = new Date(milliseconds)
  if (Number.isNaN(value.getTime())) return null
  const date = `${String(value.getUTCFullYear()).padStart(4, '0')}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
  if (dateOnly) return date
  const hours = value.getUTCHours()
  const minutes = value.getUTCMinutes()
  const seconds = value.getUTCSeconds()
  return `${date}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function parseDate(value: string, format: string | null, raw: unknown): string | null {
  if (format === null) return parseExcelSerial(raw, true)
  const patterns: Record<string, RegExp> = {
    'yyyy-MM-dd': /^(\d{4})-(\d{2})-(\d{2})$/,
    'dd/MM/yyyy': /^(\d{2})\/(\d{2})\/(\d{4})$/,
    'MM/dd/yyyy': /^(\d{2})\/(\d{2})\/(\d{4})$/,
    'yyyy/MM/dd': /^(\d{4})\/(\d{2})\/(\d{2})$/,
    'dd-MM-yyyy': /^(\d{2})-(\d{2})-(\d{4})$/,
  }
  const match = patterns[format]?.exec(value.trim())
  if (!match) return parseExcelSerial(raw, true)
  const numbers = match.slice(1).map(Number)
  const year = format.startsWith('yyyy') ? numbers[0]! : numbers[2]!
  const month = format.startsWith('MM') ? numbers[0]! : numbers[1]!
  const day = format === 'MM/dd/yyyy' ? numbers[1]! : format.startsWith('dd') ? numbers[0]! : numbers[2]!
  return isoDate(year, month, day)
}

function parseTime(value: string, format: string | null, raw: unknown): string | null {
  if (format === null) {
    const serial = typeof raw === 'number' ? raw : Number(value.trim())
    if (Number.isFinite(serial) && serial >= 0 && serial < 1) {
      const totalSeconds = Math.round(serial * 86_400) % 86_400
      return `${String(Math.floor(totalSeconds / 3600)).padStart(2, '0')}:${String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
    }
    return null
  }
  if (format === 'HH:mm' || format === 'HH:mm:ss') {
    const pattern = format === 'HH:mm' ? /^(\d{2}):(\d{2})$/ : /^(\d{2}):(\d{2}):(\d{2})$/
    const match = pattern.exec(value.trim())
    if (!match) return null
    const hour = Number(match[1])
    const minute = Number(match[2])
    const second = Number(match[3] ?? 0)
    if (hour > 23 || minute > 59 || second > 59) return null
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`
  }
  const twelveHour = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(value.trim())
  if (!twelveHour) return null
  let hour = Number(twelveHour[1])
  const minute = Number(twelveHour[2])
  if (hour < 1 || hour > 12 || minute > 59) return null
  if (twelveHour[3]!.toLocaleLowerCase() === 'pm' && hour !== 12) hour += 12
  if (twelveHour[3]!.toLocaleLowerCase() === 'am' && hour === 12) hour = 0
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`
}

function parseDatetime(value: string, format: string | null, raw: unknown): string | null {
  if (format === null) return parseExcelSerial(raw, false)
  const parts = format.split(' ')
  const dateFormat = parts[0] ?? ''
  const timeFormat = parts.slice(1).join(' ')
  const separator = format.includes('hh:mm a') ? ' ' : ' '
  const split = value.trim().split(separator)
  if (split.length < 2) return null
  const date = parseDate(split[0] ?? '', dateFormat, undefined)
  const time = parseTime(split.slice(1).join(separator), timeFormat, undefined)
  return date && time ? `${date}T${time}` : null
}

function errorForRow(code: ImportTemplatePreviewError['code'], rowNo: number, field: ImportTemplateTargetField, messageAr: string, messageEn: string, sourceColumn?: string): ImportTemplatePreviewError {
  return {
    code,
    message_ar: messageAr,
    message_en: messageEn,
    source_row_no: rowNo,
    target_field: field,
    ...(sourceColumn === undefined ? {} : { source_column: sourceColumn }),
  }
}

function exampleValue(target: ImportTemplateTargetField, version: ImportTemplateVersionRow): string {
  if (target === 'raw_badge') return 'EXAMPLE-BADGE'
  if (target === 'punch_datetime') return version.datetime_format?.includes('ss') ? '2026-01-02 08:00:00' : '2026-01-02 08:00'
  if (target === 'punch_date') return version.date_format === 'dd/MM/yyyy' ? '02/01/2026' : version.date_format === 'MM/dd/yyyy' ? '01/02/2026' : version.date_format === 'yyyy/MM/dd' ? '2026/01/02' : version.date_format === 'dd-MM-yyyy' ? '02-01-2026' : '2026-01-02'
  if (target === 'punch_time') return version.time_format === 'hh:mm a' ? '08:00 AM' : version.time_format === 'HH:mm:ss' ? '08:00:00' : '08:00'
  if (target === 'punch_state') return version.state_mapping[0]?.source_value ?? 'Check In'
  if (target === 'device_serial') return 'EXAMPLE-DEVICE'
  if (target === 'device_name') return 'Example device'
  if (target === 'work_code') return 'REGULAR'
  if (target === 'work_code_alias') return 'Regular'
  if (target === 'temperature') return '36.5'
  if (target === 'mask') return 'No'
  if (target === 'employee_name') return 'Example employee'
  if (target === 'employee_number') return 'EXAMPLE-EMPLOYEE'
  if (target === 'department') return 'Example department'
  return 'EXAMPLE-DEPARTMENT'
}

function sampleCsvRow(cells: readonly string[], delimiter: ImportTemplateDelimiter): string {
  return cells
    .map((cell) => {
      const escaped = cell.replaceAll('"', '""')
      return escaped.includes(delimiter) || escaped.includes('"') || escaped.includes('\n') ? `"${escaped}"` : escaped
    })
    .join(delimiter)
}

function workbookBytes(rows: string[][], version: ImportTemplateVersionRow): Buffer {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  const targetIndex = version.sheet_index ?? 0
  for (let index = 0; index < targetIndex; index += 1) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[]]), `Sheet${index + 1}`)
  }
  XLSX.utils.book_append_sheet(workbook, sheet, version.sheet_name ?? `Sheet${targetIndex + 1}`)
  return XLSX.write(workbook, { type: 'buffer', bookType: version.file_type === 'xls' ? 'biff8' : 'xlsx' }) as Buffer
}

export function generateTemplateSample(version: ImportTemplateVersionRow): { bytes: Buffer; fileName: string; contentType: string } {
  if (version.reader_mode === 'biotime') {
    const rows = [
      ['Transaction'],
      ['From 2026-01-01 To 2026-01-31'],
      ['Employee: Example employee [EXAMPLE-BADGE] Position: [Example] Department: Example[1]'],
      [...BIOTIME_COLUMNS],
      ['2026-01-02', '08:00', 'Check In', '', '', '', '', 'EXAMPLE-DEVICE', 'Example device', 'BioTime'],
    ]
    return { bytes: workbookBytes(rows, version), fileName: 'biotime-template-sample.xlsx', contentType: contentType('xlsx') }
  }
  if (version.reader_mode === 'filo') {
    const rows = [
      [...FILO_HEADER],
      ['EXAMPLE-BADGE', 'Example', 'employee', 'EXAMPLE-DEPT', 'Example department', '2026-01-02', 'Friday', '08:00', '17:00', '09:00'],
    ]
    return { bytes: workbookBytes(rows, version), fileName: 'filo-template-sample.xls', contentType: contentType('xls') }
  }
  if (version.reader_mode === 'biotime_csv') {
    const textRows = [
      'Transaction',
      'From 2026-01-01 To 2026-01-31',
      'Employee: Example employee [EXAMPLE-BADGE] Position: [Example] Department: Example[1]',
      BIOTIME_COLUMNS.join(','),
      ['2026-01-02', '08:00', 'Check In', '', '', '', '', 'EXAMPLE-DEVICE', 'Example device', 'BioTime'].join(','),
    ]
    return { bytes: Buffer.from(`${textRows.join('\n')}\n`, 'utf8'), fileName: 'biotime-csv-template-sample.csv', contentType: contentType('csv') }
  }

  const orderedMappings = [...version.mappings]
  const sourceColumnsForSample = orderedMappings.map((mapping) => mapping.source_column)
  const sample = orderedMappings.map((mapping) => exampleValue(mapping.target_field, version))
  if (version.file_type === 'csv') {
    const rows: string[] = []
    if (version.has_header) {
      for (let index = 1; index < version.header_row; index += 1) rows.push('')
      rows.push(sampleCsvRow(sourceColumnsForSample, version.delimiter ?? ','))
    }
    rows.push(sampleCsvRow(sample, version.delimiter ?? ','))
    return { bytes: Buffer.from(`${rows.join('\n')}\n`, 'utf8'), fileName: 'attendance-template-sample.csv', contentType: contentType('csv') }
  }
  const rows: string[][] = []
  if (version.has_header) {
    for (let index = 1; index < version.header_row; index += 1) rows.push([])
    rows.push(sourceColumnsForSample)
  }
  rows.push(sample)
  return { bytes: workbookBytes(rows, version), fileName: `attendance-template-sample.${version.file_type}`, contentType: contentType(version.file_type) }
}

function builtInColumns(version: ImportTemplateVersionRow): ImportTemplatePreviewColumn[] {
  const mappingBySource: Record<string, ImportTemplateTargetField> = version.reader_mode === 'filo'
    ? {
        'Employee ID': 'raw_badge',
        Date: 'punch_date',
        'First Check In': 'punch_time',
        'Last Check Out': 'punch_time',
        'Department Code': 'department_code',
        Department: 'department',
        'First Name': 'employee_name',
        'Last Name': 'employee_name',
      }
    : {
        Date: 'punch_date',
        Time: 'punch_time',
        'Punch State': 'punch_state',
        'Serial Number': 'device_serial',
        'Device Name': 'device_name',
        'Work Code': 'work_code',
        'Work Code Alias': 'work_code_alias',
        Temperature: 'temperature',
        Mask: 'mask',
      }
  const labels = version.reader_mode === 'filo' ? FILO_HEADER : BIOTIME_COLUMNS
  return labels.map((sourceColumn) => {
    const target = mappingBySource[sourceColumn] ?? null
    return {
      source_column: sourceColumn,
      mapped_target: target,
      mapped_target_label_ar: target ? IMPORT_TEMPLATE_TARGET_LABEL_AR[target] : null,
      sample_values: [],
      unmapped: target === null,
    }
  })
}

function builtInPreviewRows(version: ImportTemplateVersionRow, parsed: ParsedFile, selectedDeviceSerial: string | null): ImportTemplatePreviewRow[] {
  return parsed.result.rows.slice(0, 10).map((row: PunchRow) => ({
    source_row_no: row.source_row_no ?? 0,
    source: (version.reader_mode === 'filo'
      ? { 'Employee ID': row.raw_badge, Date: row.punched_at_local.slice(0, 10), 'First Check In': row.punch_state === 'check_in' ? row.punched_at_local.slice(11) : '', 'Last Check Out': row.punch_state === 'check_out' ? row.punched_at_local.slice(11) : '' }
      : { Date: row.punched_at_local.slice(0, 10), Time: row.punched_at_local.slice(11), 'Punch State': row.punch_state === 'check_in' ? 'Check In' : 'Check Out', 'Serial Number': row.device_serial, 'Device Name': row.device_name ?? '' }) as Record<string, string>,
    mapped: {
      raw_badge: row.raw_badge,
      punched_at_local: row.punched_at_local,
      punch_state: row.punch_state,
      device_serial: selectedDeviceSerial ?? row.device_serial,
      site_id: null,
    },
    valid: true,
    errors: [],
  }))
}

function parseGeneric(
  bytes: Uint8Array | Buffer,
  version: ImportTemplateVersionRow,
  selectedDeviceSerial: string | null,
): TemplateReadResult {
  const tabular = version.file_type === 'csv'
    ? parseDelimited(bytes, version.delimiter ?? ',')
    : parseWorkbook(bytes, version)
  if ('code' in tabular) {
    return {
      parsed: emptyParsed(tabular.message_en),
      columns: [],
      preview_rows: [],
      errors: [tabular],
    }
  }
  const sources = sourceColumns(tabular.rows, version)
  if ('code' in sources) {
    return { parsed: emptyParsed(sources.message_en, tabular.physical_rows), columns: [], preview_rows: [], errors: [sources] }
  }
  const mapped = mappingForColumns(sources.labels, version.mappings)
  const columns = mapped.columns.map((column) => ({
    ...column,
    sample_values: sources.data.slice(0, 3).map((row) => text(row.cells[sources.labels.indexOf(column.source_column)]?.display)).filter((value) => value !== ''),
  }))
  if (mapped.errors.length > 0) {
    return { parsed: emptyParsed('template structure mismatch', tabular.physical_rows), columns, preview_rows: [], errors: mapped.errors }
  }

  const rows: PunchRow[] = []
  const previewRows: ImportTemplatePreviewRow[] = []
  const rowErrors: ImportTemplatePreviewError[] = []
  const mapValue = (cells: RawCell[], target: ImportTemplateTargetField): RawCell => cells[mapped.byTarget.get(target) ?? -1] ?? { display: '', raw: '' }
  const stateMap = new Map(version.state_mapping.map((entry) => [normalize(entry.source_value), entry.target_state]))

  for (const row of sources.data) {
    const source = Object.fromEntries(sources.labels.map((label, index) => [label, text(row.cells[index]?.display)]))
    const errors: ImportTemplatePreviewError[] = []
    const badgeCell = mapValue(row.cells, 'raw_badge')
    const badge = text(badgeCell.display)
    if (badge === '') errors.push(errorForRow('required_value_missing', row.row_no, 'raw_badge', `معرّف البطاقة مفقود في الصف ${row.row_no}`, `The badge identifier is missing on row ${row.row_no}.`, sources.labels[mapped.byTarget.get('raw_badge') ?? -1]))

    let punchedAt: string | null = null
    if (mapped.byTarget.has('punch_datetime')) {
      const target = mapValue(row.cells, 'punch_datetime')
      punchedAt = parseDatetime(target.display, version.datetime_format, target.raw)
      if (!punchedAt) errors.push(errorForRow('date_parse_error', row.row_no, 'punch_datetime', `تعذر قراءة التاريخ والوقت في الصف ${row.row_no}`, `The date/time could not be read on row ${row.row_no}.`, sources.labels[mapped.byTarget.get('punch_datetime') ?? -1]))
    } else {
      const dateTarget = mapValue(row.cells, 'punch_date')
      const timeTarget = mapValue(row.cells, 'punch_time')
      const date = parseDate(dateTarget.display, version.date_format, dateTarget.raw)
      const time = parseTime(timeTarget.display, version.time_format, timeTarget.raw)
      if (!date) errors.push(errorForRow('date_parse_error', row.row_no, 'punch_date', `تعذر قراءة التاريخ في الصف ${row.row_no}`, `The date could not be read on row ${row.row_no}.`, sources.labels[mapped.byTarget.get('punch_date') ?? -1]))
      if (!time) errors.push(errorForRow('date_parse_error', row.row_no, 'punch_time', `تعذر قراءة الوقت في الصف ${row.row_no}`, `The time could not be read on row ${row.row_no}.`, sources.labels[mapped.byTarget.get('punch_time') ?? -1]))
      if (date && time) punchedAt = `${date}T${time}`
    }

    const stateCell = mapValue(row.cells, 'punch_state')
    const state = stateMap.get(normalize(stateCell.display)) ?? null
    if (!state) errors.push(errorForRow('state_unknown', row.row_no, 'punch_state', `القيمة ${stateCell.display || 'الفارغة'} غير معروفة في عمود الحالة`, `The punch state '${stateCell.display}' is not recognised on row ${row.row_no}.`, sources.labels[mapped.byTarget.get('punch_state') ?? -1]))

    const sourceDevice = mapped.byTarget.has('device_serial') ? text(mapValue(row.cells, 'device_serial').display) : ''
    const deviceSerial = selectedDeviceSerial ?? sourceDevice
    if (deviceSerial === '') errors.push(errorForRow('device_required', row.row_no, 'device_serial', 'يجب اختيار جهاز لأن القالب لا يحدد الرقم التسلسلي', 'A device must be selected because the template does not provide a device serial.', sources.labels[mapped.byTarget.get('device_serial') ?? -1]))

    const sourceEvidence: Record<string, unknown> = {}
    for (const target of ['employee_name', 'employee_number', 'department', 'department_code'] as const) {
      if (mapped.byTarget.has(target)) {
        const value = text(mapValue(row.cells, target).display)
        if (value !== '') sourceEvidence[target] = value
      }
    }
    const punch: PunchRow = {
      device_serial: deviceSerial,
      device_name: mapped.byTarget.has('device_name') ? text(mapValue(row.cells, 'device_name').display) || null : null,
      raw_badge: badge,
      punched_at_local: punchedAt ?? '1970-01-01T00:00:00',
      punch_state: state ?? 'check_in',
      work_code: mapped.byTarget.has('work_code') ? text(mapValue(row.cells, 'work_code').display) || null : null,
      work_code_alias: mapped.byTarget.has('work_code_alias') ? text(mapValue(row.cells, 'work_code_alias').display) || null : null,
      temperature: mapped.byTarget.has('temperature') ? text(mapValue(row.cells, 'temperature').display) || null : null,
      mask: mapped.byTarget.has('mask') ? text(mapValue(row.cells, 'mask').display) || null : null,
      data_source: 'template',
      source_evidence: sourceEvidence,
      source_row_no: row.row_no,
    }
    if (errors.length === 0) rows.push(punch)
    if (previewRows.length < 10) {
      previewRows.push({
        source_row_no: row.row_no,
        source,
        mapped: {
          raw_badge: badge || null,
          punched_at_local: punchedAt,
          punch_state: state,
          device_serial: deviceSerial || null,
          site_id: null,
        },
        valid: errors.length === 0,
        errors,
      })
    }
    rowErrors.push(...errors)
  }

  return {
    parsed: {
      result: { rows, declared_window: null, warnings: [] },
      physical_rows: tabular.physical_rows,
      batch_error: null,
    },
    columns,
    preview_rows: previewRows,
    errors: rowErrors,
  }
}

function builtInResult(version: ImportTemplateVersionRow, bytes: Uint8Array | Buffer, selectedDeviceSerial: string | null): TemplateReadResult {
  let parsed: ParsedFile
  if (version.reader_mode === 'filo') parsed = parseFiloXlsFile(Buffer.from(bytes))
  else if (version.reader_mode === 'biotime_csv') parsed = parseCsvUpload(bytes)
  else if (isOoxmlWorkbook(bytes)) parsed = parseBioTimeWorkbook(Buffer.from(bytes))
  else parsed = parseBioTimeText(Buffer.from(bytes).toString('utf8'))
  const authoritative = selectedDeviceSerial === null
    ? parsed
    : {
        ...parsed,
        result: {
          ...parsed.result,
          rows: parsed.result.rows.map((row) => ({ ...row, device_serial: selectedDeviceSerial })),
        },
      }
  const errors: ImportTemplatePreviewError[] = parsed.batch_error
    ? [structuralError('template_structure_mismatch', 'الملف لا يطابق القالب المختار', 'The file does not match the selected built-in template.')]
    : parsed.result.warnings.filter((warning) => warning.code === 'row_unparseable').map((warning) => ({
        code: 'template_structure_mismatch' as const,
        message_ar: warning.source_row_no === undefined
          ? 'الملف لا يطابق القالب المختار'
          : `الملف لا يطابق القالب المختار في الصف ${warning.source_row_no}`,
        message_en: warning.source_row_no === undefined
          ? 'The file does not match the selected built-in template.'
          : `The file does not match the selected built-in template at row ${warning.source_row_no}.`,
        source_row_no: warning.source_row_no ?? undefined,
      }))
  return {
    parsed: authoritative,
    columns: builtInColumns(version),
    preview_rows: builtInPreviewRows(version, authoritative, selectedDeviceSerial),
    errors,
  }
}

export function readTemplateFile(
  version: ImportTemplateVersionRow,
  bytes: Uint8Array | Buffer,
  fileName: string,
  selectedDeviceSerial: string | null,
): TemplateReadResult {
  const extension = fileExtension(fileName)
  // The legacy BioTime export contract has two physical representations: the
  // OOXML workbook and the original UTF-8 text export. Its system template is
  // represented by the workbook shape for samples, but the same dedicated
  // reader must continue to accept the text filenames that direct uploads
  // already accept. Custom templates and the other system readers remain
  // strict about their configured extension.
  const acceptedBioTimeExtensions = version.reader_mode === 'biotime' &&
    (extension === 'xlsx' || extension === 'csv' || extension === 'txt')
  if (extension !== version.file_type && !acceptedBioTimeExtensions) {
    const error = structuralError('file_type_mismatch', 'نوع الملف لا يطابق نوع القالب المختار', `The selected template expects a .${version.file_type} file.`, fileName)
    return { parsed: emptyParsed(error.message_en), columns: [], preview_rows: [], errors: [error] }
  }
  if (version.reader_mode === 'generic') return parseGeneric(bytes, version, selectedDeviceSerial)
  return builtInResult(version, bytes, selectedDeviceSerial)
}

export function templateReaderModeLabel(mode: ImportTemplateReaderMode): string {
  return mode === 'generic' ? 'generic' : mode
}
