import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  type AdjustRecordInput,
  type ManualEntryInput,
  type MapTimesheetImportInput,
  type TimesheetImportHeader,
  type TimesheetImportPreview,
  type TimesheetImportPreviewRow,
  type TimesheetImportResult,
  type TimesheetRowCode,
  type UploadTimesheetImportInput,
  type PersonRow,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { contractScopeClause, createPersonService } from '../../../kernel/identity/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { createGridService } from '../index.js'
import { readTimesheetTabularFile, type TimesheetTabularFile } from '../ingestion/import-template-reader.js'
import { checkManualWrite, type ManualWriteInput, type ManualWriteRefusal } from '../grid/manual-write-rules.js'
import type { ManualEntryWriteContext } from '../grid/manual-entry.service.js'

const MAX_ROWS = 5_000
const DAY_SECONDS = 86_400
const EXPIRY_HOURS = 24

type ImportRowDb = {
  import_id: string
  legal_entity_id: string
  row_no: number
  raw: { values: Record<string, unknown>; display: Record<string, string> }
  person_id: string | null
  contract_id: string | null
  entry_date: string | null
  in_at: string | null
  out_at: string | null
  seconds: number | null
  verdict: TimesheetImportPreviewRow['verdict'] | null
  error_codes: TimesheetRowCode[]
  existing_record_id: string | null
  existing_record_source: string | null
  result_outcome: TimesheetImportResult['rows'][number]['outcome'] | null
  result_code: TimesheetRowCode | null
  result_record_id: string | null
}

type ExistingAttendance = {
  id: string
  source_flag: string
  manual_in_at: Date | null
  manual_out_at: Date | null
  payable_seconds: number
  device_seconds: number
  times_unknown: boolean
  version: number
}

type RowEvaluation = {
  row: TimesheetImportPreviewRow
  personId: string | null
  contractId: string | null
  reasonCodeId: string | null
  note: string | null
  writeInput: ManualEntryInput | null
  adjustmentInput: Omit<AdjustRecordInput, 'expected_version'> | null
}

function fail(code: string, messageAr: string, messageEn: string, status = 422, details?: Record<string, unknown>): never {
  throw new DomainError({
    code: code as keyof typeof DOMAIN_ERROR_CODES,
    status,
    messageAr,
    messageEn,
    details,
  })
}

function cellValue(raw: ImportRowDb['raw'], mapping: Record<string, string>, field: string): { display: string; raw: unknown } {
  const header = Object.entries(mapping).find(([, target]) => target === field)?.[0]
  if (!header) return { display: '', raw: '' }
  return {
    display: raw.display[header] ?? '',
    raw: raw.values[header] ?? '',
  }
}

function normalizeHeader(value: string): string {
  return value.normalize('NFKC').trim().replace(/[ًٌٍَُِّْـ\s_()-]+/g, '').toLocaleLowerCase()
}

function suggestedMapping(headers: string[]): Record<string, string> {
  const aliases: Array<[string, string[]]> = [
    ['employee_number', ['الرقم الوظيفي', 'رقم الموظف', 'employee number', 'employee no', 'job number']],
    ['date', ['التاريخ', 'date']],
    ['in', ['دخول', 'وقت الدخول', 'in', 'check in']],
    ['out', ['خروج', 'وقت الخروج', 'out', 'check out']],
    ['hours', ['ساعات', 'عدد الساعات', 'hours', 'duration']],
    ['reason_code', ['السبب', 'رمز السبب', 'reason', 'reason code']],
    ['note', ['ملاحظة', 'ملاحظات', 'note', 'notes']],
  ]
  const mapping: Record<string, string> = {}
  const used = new Set<string>()
  for (const header of headers) {
    const normalized = normalizeHeader(header)
    const match = aliases.find(([field, names]) => !used.has(field) && names.some((name) => normalizeHeader(name) === normalized))
    if (match) {
      mapping[header] = match[0]
      used.add(match[0])
    }
  }
  return mapping
}

function parsedTable(bytes: Uint8Array | Buffer, fileName: string): TimesheetTabularFile {
  const parsed = readTimesheetTabularFile(bytes, fileName)
  if ('code' in parsed) {
    fail(DOMAIN_ERROR_CODES.ValidationFailed, parsed.message_ar, parsed.message_en, 422, {
      fields: [{ path: 'file', code: parsed.code, message_ar: parsed.message_ar, message_en: parsed.message_en }],
    })
  }
  if (parsed.rows.length > MAX_ROWS) {
    fail(DOMAIN_ERROR_CODES.ImportPreviewInvalid, `الملف يتجاوز الحد البالغ ${MAX_ROWS} صف`, `the file exceeds the ${MAX_ROWS}-row limit`, 422)
  }
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    fail(DOMAIN_ERROR_CODES.ImportPreviewInvalid, 'الملف لا يحتوي على عناوين وصفوف بيانات', 'the file must contain headers and at least one data row', 422)
  }
  return parsed
}

function rowPayload(file: TimesheetTabularFile, row: TimesheetTabularFile['rows'][number]): ImportRowDb['raw'] {
  const values: Record<string, unknown> = {}
  const display: Record<string, string> = {}
  file.headers.forEach((header, index) => {
    const cell = row.cells[index]
    values[header] = cell?.raw ?? ''
    display[header] = cell?.display ?? ''
  })
  return { values, display }
}

function excelDate(raw: unknown): string | null {
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isFinite(value) || value < 1 || value > 80_000) return null
  const date = new Date(Math.round((value - 25_569) * DAY_SECONDS * 1000))
  if (Number.isNaN(date.getTime())) return null
  return `${date.getUTCFullYear().toString().padStart(4, '0')}-${(date.getUTCMonth() + 1).toString().padStart(2, '0')}-${date.getUTCDate().toString().padStart(2, '0')}`
}

function parseDate(display: string, raw: unknown): string | null {
  const text = display.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
  let year: number
  let month: number
  let day: number
  if (iso) {
    year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3])
  } else if (dmy) {
    day = Number(dmy[1]); month = Number(dmy[2]); year = Number(dmy[3])
  } else {
    return excelDate(raw)
  }
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null
  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`
}

function parseTime(display: string, raw: unknown): string | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(display.trim())
  if (match) {
    const hour = Number(match[1]); const minute = Number(match[2]); const second = Number(match[3] ?? 0)
    if (hour > 23 || minute > 59 || second > 59) return null
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  }
  const fraction = typeof raw === 'number' ? raw : Number(display.trim())
  if (!Number.isFinite(fraction) || fraction < 0 || fraction >= 1) return null
  const totalMinutes = Math.round(fraction * 1_440) % 1_440
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`
}

function parseHours(display: string, raw: unknown): number | null {
  const text = display.trim()
  if (text === '') return null
  let seconds: number
  const duration = /^(\d{1,3}):(\d{2})$/.exec(text)
  if (duration) {
    const hours = Number(duration[1]); const minutes = Number(duration[2])
    if (minutes > 59) return null
    seconds = hours * 3_600 + minutes * 60
  } else {
    const decimal = typeof raw === 'number' ? raw : Number(text)
    if (!Number.isFinite(decimal) || decimal < 0) return null
    try {
      seconds = Hours.fromDecimalHours(String(decimal)).seconds
    } catch {
      return null
    }
  }
  return Number.isInteger(seconds) && seconds <= DAY_SECONDS ? seconds : null
}

function durationForInterval(inAt: string, outAt: string): number {
  const [inHour, inMinute] = inAt.split(':').map(Number)
  const [outHour, outMinute] = outAt.split(':').map(Number)
  let end = (outHour ?? 0) * 60 + (outMinute ?? 0)
  const start = (inHour ?? 0) * 60 + (inMinute ?? 0)
  if (end <= start) end += 1_440
  return (end - start) * 60
}

function timeText(value: Date | string | null): string | null {
  if (value === null) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function rowMessage(code: TimesheetRowCode): string {
  const labels: Record<TimesheetRowCode, string> = {
    unknown_employee: 'لم يُعثر على رقم الموظف ضمن الأشخاص المتاحين لك',
    ambiguous_employee: 'رقم الموظف يشير إلى أكثر من شخص',
    no_effective_contract: 'لا يوجد عقد ساري لهذا الموظف في هذا التاريخ',
    multiple_contracts: 'للموظف أكثر من عقد ساري؛ حدّد العقد قبل الاستيراد',
    out_of_scope: 'العقد خارج نطاق المواقع المتاح لك',
    period_proposed: 'الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً',
    period_closed: 'الشهر مغلق ولا يمكن تعديل الدوام فيه',
    invalid_date: 'التاريخ غير صالح أو غير مدعوم',
    invalid_time: 'وقت الدخول أو الخروج غير صالح',
    invalid_hours: 'عدد الساعات غير صالح؛ أدخل قيمة لا تتجاوز 24 ساعة',
    overlap: 'وقت الدوام يتداخل مع سجل آخر',
    person_day_over_24h: 'إجمالي دوام الموظف في هذا اليوم يتجاوز 24 ساعة',
    duplicate_row: 'يتكرر الموظف في التاريخ نفسه داخل الملف',
    reason_invalid: 'رمز السبب غير متاح أو يحتاج إلى ملاحظة',
    device_attendance_exists: 'يوجد سجل مرتبط بالبصمة؛ صحّحه من شاشة مراجعة البصمة',
    adjust_permission: 'لا تملك صلاحية تعديل سجل دوام موجود',
  }
  return labels[code] ?? code
}

function refusalCode(refusal: ManualWriteRefusal): TimesheetRowCode {
  switch (refusal.code) {
    case 'OutOfScope': return 'out_of_scope'
    case DOMAIN_ERROR_CODES.ContractNotEffective: return 'no_effective_contract'
    case DOMAIN_ERROR_CODES.PeriodClosed: return 'period_closed'
    case DOMAIN_ERROR_CODES.PeriodProposed: return 'period_proposed'
    case DOMAIN_ERROR_CODES.AttendanceOverlap: return 'overlap'
    case DOMAIN_ERROR_CODES.PersonDayOver24h: return 'person_day_over_24h'
    case DOMAIN_ERROR_CODES.ReasonRequired: return 'reason_invalid'
    case DOMAIN_ERROR_CODES.AttendanceRecordExists: return 'device_attendance_exists'
    case DOMAIN_ERROR_CODES.ValidationFailed: {
      const fields = (refusal.details as { field_errors?: Array<{ path?: string[] }> } | undefined)?.field_errors ?? []
      const paths = fields.map((field) => field.path?.join('.') ?? '')
      if (paths.some((path) => path.includes('reason_code_id') || path.includes('note'))) return 'reason_invalid'
      if (paths.some((path) => path.includes('seconds'))) return 'invalid_hours'
      return 'invalid_time'
    }
    default: return 'invalid_hours'
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && /does not exist|not found/i.test(error.message)
}

async function resolvePerson(employeeNumber: string, entryDate: string, scope: ScopeContext): Promise<PersonRow | null | 'ambiguous'> {
  const service = createPersonService()
  let masterLookup: PersonRow | null = null
  try {
    masterLookup = await service.byJobNumber(employeeNumber, scope)
  } catch (error) {
    if (!isNotFound(error)) throw error
  }

  const { rows } = await appPool().query<{ person_id: string; valid_from: string; valid_to: string | null }>(
    `SELECT DISTINCT pi.person_id, pi.valid_from::text AS valid_from, pi.valid_to::text AS valid_to
       FROM person_identifier pi
       JOIN person p ON p.id = pi.person_id
      WHERE pi.kind = 'internal_reference' AND pi.value = $1 AND p.legal_entity_id = $2`,
    [employeeNumber, scope.principal.legalEntityId],
  )
  const effectiveIds = [...new Set(rows
    .filter((row) => row.valid_from <= entryDate && (row.valid_to === null || entryDate < row.valid_to))
    .map((row) => row.person_id))]

  const visible: PersonRow[] = []
  for (const personId of effectiveIds) {
    try {
      visible.push(await service.get(personId, scope))
    } catch (error) {
      if (!isNotFound(error)) throw error
    }
  }
  if (masterLookup && effectiveIds.length === 0 && masterLookup.master_job_number === employeeNumber) {
    visible.push(masterLookup)
  }
  if (visible.length > 1) return 'ambiguous'
  if (visible[0]) return visible[0]
  return null
}

async function resolveContract(personId: string, entryDate: string, scope: ScopeContext, tx: Tx): Promise<
  | { id: string; person_id: string; site_id: string; department_id: string | null }
  | 'none'
  | 'multiple'
  | 'out_of_scope'
> {
  const values: unknown[] = [personId, scope.principal.legalEntityId, entryDate]
  const scopedClause = contractScopeClause(scope, values, 'ec')
  const { rows } = await tx.query<{ id: string; person_id: string; site_id: string; department_id: string | null }>(
    `SELECT ec.id, ec.person_id, ec.site_id, ec.department_id
       FROM employment_contract ec
      WHERE ec.person_id = $1 AND ec.legal_entity_id = $2
        AND ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR $3::date < ec.effective_to)
        AND ec.status <> 'suspended'
        ${scopedClause ? `AND ${scopedClause}` : ''}
      ORDER BY ec.id`,
    values,
  )
  if (rows.length > 1) return 'multiple'
  if (rows[0]) return rows[0]
  const hidden = await tx.query(
    `SELECT 1 FROM employment_contract ec
      WHERE ec.person_id = $1 AND ec.legal_entity_id = $2
        AND ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR $3::date < ec.effective_to)
        AND ec.status <> 'suspended'
      LIMIT 1`,
    [personId, scope.principal.legalEntityId, entryDate],
  )
  return hidden.rowCount ? 'out_of_scope' : 'none'
}

async function reasonFor(code: string, legalEntityId: string, tx: Tx): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE domain = 'attendance_correction' AND code = $1
        AND legal_entity_id = $2 AND retired_at IS NULL`,
    [code, legalEntityId],
  )
  return rows[0]?.id ?? null
}

async function existingAttendance(contractId: string, date: string, legalEntityId: string, tx: Tx): Promise<ExistingAttendance | null> {
  const { rows } = await tx.query<ExistingAttendance>(
    `SELECT id, source_flag, manual_in_at, manual_out_at, payable_seconds, device_seconds, times_unknown, version
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date AND legal_entity_id = $3`,
    [contractId, date, legalEntityId],
  )
  return rows[0] ?? null
}

function sameValue(existing: ExistingAttendance, input: ManualEntryInput): boolean {
  if (input.in_at !== undefined && input.out_at !== undefined) {
    return timeText(existing.manual_in_at) === input.in_at && timeText(existing.manual_out_at) === input.out_at
  }
  return input.seconds !== undefined && existing.times_unknown && existing.payable_seconds === input.seconds.seconds
}

async function evaluateRow(
  row: ImportRowDb,
  mapping: Record<string, string>,
  defaultReasonCodeId: string,
  defaultNote: string | null,
  scope: ScopeContext,
  tx: Tx,
): Promise<RowEvaluation> {
  const errorCodes: TimesheetRowCode[] = []
  const employeeNumber = cellValue(row.raw, mapping, 'employee_number').display.trim()
  const dateCell = cellValue(row.raw, mapping, 'date')
  const entryDate = parseDate(dateCell.display, dateCell.raw)
  const inCell = cellValue(row.raw, mapping, 'in')
  const outCell = cellValue(row.raw, mapping, 'out')
  const hoursCell = cellValue(row.raw, mapping, 'hours')
  const inAt = inCell.display.trim() ? parseTime(inCell.display, inCell.raw) : null
  const outAt = outCell.display.trim() ? parseTime(outCell.display, outCell.raw) : null
  const hasIn = inCell.display.trim() !== ''
  const hasOut = outCell.display.trim() !== ''
  const hasHours = hoursCell.display.trim() !== ''
  const seconds = hasHours ? parseHours(hoursCell.display, hoursCell.raw) : null

  if (!employeeNumber) errorCodes.push('unknown_employee')
  if (!entryDate) errorCodes.push('invalid_date')
  if (hasHours && (hasIn || hasOut)) errorCodes.push('invalid_hours')
  else if (hasHours && seconds === null) errorCodes.push('invalid_hours')
  else if (!hasHours && (!hasIn || !hasOut || inAt === null || outAt === null)) errorCodes.push('invalid_time')
  const proposedSeconds = hasHours ? seconds : (inAt && outAt ? durationForInterval(inAt, outAt) : null)

  let person: PersonRow | null = null
  if (employeeNumber && entryDate) {
    const resolved = await resolvePerson(employeeNumber, entryDate, scope)
    if (resolved === 'ambiguous') errorCodes.push('ambiguous_employee')
    else if (!resolved) errorCodes.push('unknown_employee')
    else person = resolved
  }
  let contract: Awaited<ReturnType<typeof resolveContract>> = 'none'
  if (person && entryDate) {
    contract = await resolveContract(person.id, entryDate, scope, tx)
    if (contract === 'none') errorCodes.push('no_effective_contract')
    if (contract === 'multiple') errorCodes.push('multiple_contracts')
    if (contract === 'out_of_scope') errorCodes.push('out_of_scope')
  }

  const rowReasonCode = cellValue(row.raw, mapping, 'reason_code').display.trim()
  const rowReasonId = rowReasonCode ? await reasonFor(rowReasonCode, scope.principal.legalEntityId, tx) : null
  if (rowReasonCode && !rowReasonId) errorCodes.push('reason_invalid')
  const reasonCodeId = rowReasonId ?? defaultReasonCodeId
  const rowNote = cellValue(row.raw, mapping, 'note').display.trim()
  const note = rowNote || defaultNote

  let existing: ExistingAttendance | null = null
  let writeInput: ManualEntryInput | null = null
  let adjustmentInput: RowEvaluation['adjustmentInput'] = null
  if (person && entryDate && typeof contract === 'object') {
    existing = await existingAttendance(contract.id, entryDate, scope.principal.legalEntityId, tx)
    const interval = inAt && outAt ? { in_at: inAt, out_at: outAt } : undefined
    const candidate: ManualEntryInput = {
      contract_id: contract.id,
      entry_date: entryDate,
      ...(interval ?? (seconds === null ? {} : { seconds: { seconds } })),
      reason_code_id: reasonCodeId,
      note,
      accepted_suggestion: false,
      suggested_seconds: null,
    }
    writeInput = candidate
    adjustmentInput = {
      kind: 'correction',
      ...(interval ?? (seconds === null ? {} : { to_seconds: { seconds } })),
      reason_code_id: reasonCodeId,
      note,
      override_id: null,
    }

    if (existing && ['آلي', 'مصلح', 'مرحّل'].includes(existing.source_flag)) {
      errorCodes.push('device_attendance_exists')
    } else if (existing && sameValue(existing, candidate)) {
      // An unchanged manual/suggested value is not an adjustment and needs no adjust permission.
    } else if (existing && !scope.principal.permissions.includes('attendance.adjustment.create')) {
      errorCodes.push('adjust_permission')
    }

    const manualCheck: ManualWriteInput = {
      contract_id: contract.id,
      entry_date: entryDate,
      mode: existing ? 'adjust' : 'create',
      ...(existing ? { record_id: existing.id } : {}),
      ...(interval ? { interval } : {}),
      ...(seconds === null ? {} : { seconds }),
      reason_code_id: reasonCodeId,
      note,
    }
    const refusals = await checkManualWrite(tx, scope, manualCheck)
    errorCodes.push(...refusals.map(refusalCode))
  }

  const uniqueCodes = [...new Set(errorCodes)]
  const hasHardError = uniqueCodes.length > 0
  const same = existing !== null && writeInput !== null && sameValue(existing, writeInput)
  const verdict: TimesheetImportPreviewRow['verdict'] = hasHardError
    ? 'reject'
    : same
      ? 'unchanged'
      : existing
        ? 'update'
        : 'create'
  const previewRow: TimesheetImportPreviewRow = {
    row_no: row.row_no,
    employee_number: employeeNumber || null,
    employee_name: person?.name_ar ?? null,
    entry_date: entryDate,
    proposed: {
      in_at: inAt,
      out_at: outAt,
      seconds: proposedSeconds,
    },
    existing: existing ? {
      id: existing.id,
      source: existing.source_flag,
      in_at: timeText(existing.manual_in_at),
      out_at: timeText(existing.manual_out_at),
      seconds: existing.payable_seconds,
    } : null,
    verdict,
    error_codes: uniqueCodes,
    error_message_ar: uniqueCodes.length ? uniqueCodes.map(rowMessage).join('؛ ') : null,
  }
  return {
    row: previewRow,
    personId: person?.id ?? null,
    contractId: typeof contract === 'object' ? contract.id : null,
    reasonCodeId,
    note,
    writeInput,
    adjustmentInput,
  }
}

async function loadImport(importId: string, legalEntityId: string, tx: Tx): Promise<{
  id: string
  legal_entity_id: string
  file_name: string
  status: string
  default_reason_code_id: string
  default_note: string | null
  mapping: Record<string, string>
  counts: Record<string, number>
  expires_at: Date
}> {
  const { rows } = await tx.query<{
    id: string; legal_entity_id: string; file_name: string; status: string; default_reason_code_id: string
    default_note: string | null; mapping: Record<string, string>; counts: Record<string, number>; expires_at: Date
  }>(
    `SELECT id, legal_entity_id, file_name, status, default_reason_code_id, default_note,
            mapping, counts, expires_at
       FROM timesheet_import WHERE id = $1 AND legal_entity_id = $2`,
    [importId, legalEntityId],
  )
  const found = rows[0]
  if (!found) throw new Error(`timesheet import ${importId} does not exist`)
  return found
}

async function loadRows(importId: string, legalEntityId: string, tx: Tx): Promise<ImportRowDb[]> {
  const { rows } = await tx.query<ImportRowDb>(
    `SELECT import_id, legal_entity_id, row_no, raw, person_id, contract_id,
            entry_date::text AS entry_date, to_char(in_at, 'HH24:MI') AS in_at,
            to_char(out_at, 'HH24:MI') AS out_at, seconds, verdict, error_codes,
            existing_record_id, existing_record_source, result_outcome, result_code, result_record_id
       FROM timesheet_import_row
      WHERE import_id = $1 AND legal_entity_id = $2 ORDER BY row_no`,
    [importId, legalEntityId],
  )
  return rows
}

function countsForPreview(rows: TimesheetImportPreviewRow[]) {
  return {
    rows: rows.length,
    create: rows.filter((row) => row.verdict === 'create').length,
    update: rows.filter((row) => row.verdict === 'update').length,
    unchanged: rows.filter((row) => row.verdict === 'unchanged').length,
    reject: rows.filter((row) => row.verdict === 'reject').length,
  }
}

function countsForResult(rows: TimesheetImportResult['rows']) {
  return {
    created: rows.filter((row) => row.outcome === 'created').length,
    updated: rows.filter((row) => row.outcome === 'updated').length,
    unchanged: rows.filter((row) => row.outcome === 'unchanged').length,
    rejected: rows.filter((row) => row.outcome === 'rejected').length,
    failed: rows.filter((row) => row.outcome === 'failed').length,
  }
}

async function resultFor(importId: string, legalEntityId: string, tx: Tx): Promise<TimesheetImportResult> {
  const parent = await loadImport(importId, legalEntityId, tx)
  const rows = await loadRows(importId, legalEntityId, tx)
  const results = rows.filter((row) => row.result_outcome !== null).map((row) => ({
    row_no: row.row_no,
    outcome: row.result_outcome as TimesheetImportResult['rows'][number]['outcome'],
    code: row.result_code,
    attendance_record_id: row.result_record_id,
    entry_date: row.entry_date,
  }))
  return { id: parent.id, status: parent.status as TimesheetImportResult['status'], counts: countsForResult(results), rows: results }
}

export function createTimesheetImportService() {
  return {
    async upload(
      body: UploadTimesheetImportInput,
      file: { bytes: Uint8Array; originalName: string | null },
      ctx: WriteContext,
      scope: ScopeContext,
    ): Promise<TimesheetImportHeader> {
      const fileName = file.originalName || 'timesheet.csv'
      const parsed = parsedTable(file.bytes, fileName)
      const mapping = suggestedMapping(parsed.headers)
      const importId = ulid()
      const checksum = createHash('sha256').update(file.bytes).digest('hex')
      const expiresAt = new Date(Date.now() + EXPIRY_HOURS * 60 * 60 * 1000)
      await inTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO timesheet_import
             (id, legal_entity_id, file_checksum, file_name, default_reason_code_id, default_note,
              mapping, created_by, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
          [importId, scope.principal.legalEntityId, checksum, fileName, body.default_reason_code_id,
            body.default_note ?? null, JSON.stringify(mapping), ctx.actorId, expiresAt],
        )
        for (const row of parsed.rows) {
          const raw = rowPayload(parsed, row)
          await tx.query(
            `INSERT INTO timesheet_import_row (import_id, legal_entity_id, row_no, raw)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [importId, scope.principal.legalEntityId, row.row_no, JSON.stringify(raw)],
          )
        }
      })
      return {
        id: importId,
        file_name: fileName,
        status: 'preview',
        headers: parsed.headers,
        suggested_mapping: mapping as TimesheetImportHeader['suggested_mapping'],
        row_count: parsed.rows.length,
        expires_at: expiresAt.toISOString(),
      }
    },

    async preview(
      importId: string,
      body: MapTimesheetImportInput,
      scope: ScopeContext,
    ): Promise<TimesheetImportPreview> {
      const result = await inTransaction(async (tx) => {
        await tx.query(
          'SELECT id FROM timesheet_import WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE',
          [importId, scope.principal.legalEntityId],
        )
        const parent = await loadImport(importId, scope.principal.legalEntityId, tx)
        if (parent.status === 'expired' || (parent.status === 'preview' && parent.expires_at.getTime() <= Date.now())) {
          await tx.query(
            "UPDATE timesheet_import SET status = 'expired' WHERE id = $1 AND legal_entity_id = $2",
            [importId, scope.principal.legalEntityId],
          )
          return { expired: true as const }
        }
        if (parent.status !== 'preview') fail(DOMAIN_ERROR_CODES.ImportPreviewClaimed, 'لا يمكن تغيير معاينة بدأ تأكيدها', 'the preview is already being confirmed', 409)
        const mapping = body.mapping as Record<string, string>
        const fields = new Set(Object.values(mapping))
        if (!fields.has('employee_number') || !fields.has('date') ||
            !((fields.has('in') && fields.has('out')) || fields.has('hours'))) {
          fail(DOMAIN_ERROR_CODES.ImportPreviewInvalid, 'اربط رقم الموظف والتاريخ والدخول والخروج أو الساعات', 'map employee number, date and either in/out or hours', 422)
        }
        await tx.query('UPDATE timesheet_import SET mapping = $2::jsonb WHERE id = $1', [importId, JSON.stringify(mapping)])
        const storedRows = await loadRows(importId, scope.principal.legalEntityId, tx)
        const evaluations: RowEvaluation[] = []
        for (const row of storedRows) {
          evaluations.push(await evaluateRow(row, mapping, parent.default_reason_code_id,
            parent.default_note, scope, tx))
        }

        const groups = new Map<string, RowEvaluation[]>()
        for (const evaluation of evaluations) {
          if (!evaluation.personId || !evaluation.row.entry_date) continue
          const key = `${evaluation.personId}\u0000${evaluation.row.entry_date}`
          groups.set(key, [...(groups.get(key) ?? []), evaluation])
        }
        for (const duplicates of groups.values()) {
          if (duplicates.length < 2) continue
          for (const duplicate of duplicates) {
            duplicate.row.verdict = 'reject'
            duplicate.row.error_codes = [...new Set([...duplicate.row.error_codes, 'duplicate_row'])] as TimesheetRowCode[]
            duplicate.row.error_message_ar = duplicate.row.error_codes.map(rowMessage).join('؛ ')
          }
        }

        for (const evaluation of evaluations) {
          await tx.query(
            `UPDATE timesheet_import_row
                SET person_id = $3, contract_id = $4, entry_date = $5::date,
                    in_at = $6::time, out_at = $7::time, seconds = $8,
                    verdict = $9, error_codes = $10, existing_record_id = $11,
                    existing_record_source = $12
              WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $13`,
            [importId, evaluation.row.row_no, evaluation.personId, evaluation.contractId,
              evaluation.row.entry_date, evaluation.row.proposed.in_at, evaluation.row.proposed.out_at,
              evaluation.row.proposed.seconds, evaluation.row.verdict, evaluation.row.error_codes,
              evaluation.row.existing?.id ?? null, evaluation.row.existing?.source ?? null,
              scope.principal.legalEntityId],
          )
        }
        const rows = evaluations.map((evaluation) => evaluation.row)
        return { expired: false as const, preview: { id: importId, status: 'preview' as const, counts: countsForPreview(rows), rows } }
      })
      if (result.expired) {
        fail(DOMAIN_ERROR_CODES.ImportPreviewExpired, 'انتهت صلاحية المعاينة؛ ارفع الملف من جديد', 'the preview has expired; upload the file again', 409)
      }
      return result.preview
    },

    async result(importId: string, legalEntityId: string): Promise<TimesheetImportResult> {
      return inTransaction(async (tx) => {
        const parent = await loadImport(importId, legalEntityId, tx)
        if (parent.status !== 'confirmed') {
          fail(DOMAIN_ERROR_CODES.ImportPreviewInvalid, 'ستظهر النتائج بعد تأكيد الاستيراد', 'results are available after confirmation', 409)
        }
        return resultFor(importId, legalEntityId, tx)
      })
    },

    async confirm(importId: string, ctx: WriteContext, scope: ScopeContext): Promise<TimesheetImportResult> {
      const legalEntityId = scope.principal.legalEntityId
      const status = await inTransaction(async (tx) => {
        const parent = await loadImport(importId, legalEntityId, tx)
        if (parent.status === 'confirmed') return 'confirmed'
        if (parent.status === 'expired' || (parent.status === 'preview' && parent.expires_at.getTime() <= Date.now())) {
          await tx.query(
            "UPDATE timesheet_import SET status = 'expired' WHERE id = $1 AND legal_entity_id = $2",
            [importId, legalEntityId],
          )
          return 'expired'
        }
        const storedRows = await loadRows(importId, legalEntityId, tx)
        if (storedRows.length === 0 || storedRows.some((row) => row.verdict === null)) {
          fail(DOMAIN_ERROR_CODES.ImportPreviewInvalid, 'أكمل معاينة الصفوف قبل التأكيد', 'preview every row before confirmation', 409)
        }
        if (parent.status === 'preview') {
          await tx.query("UPDATE timesheet_import SET status = 'confirming' WHERE id = $1 AND status = 'preview'", [importId])
        }
        return 'confirming'
      })
      if (status === 'expired') {
        fail(DOMAIN_ERROR_CODES.ImportPreviewExpired, 'انتهت صلاحية المعاينة؛ ارفع الملف من جديد', 'the preview has expired; upload the file again', 409)
      }
      if (status === 'confirmed') return inTransaction((tx) => resultFor(importId, legalEntityId, tx))

      const header = await inTransaction((tx) => loadImport(importId, legalEntityId, tx))
      const mapping = header.mapping
      const rows = await inTransaction((tx) => loadRows(importId, legalEntityId, tx))
      for (const stored of rows) {
        if (stored.result_outcome !== null) continue
        try {
          await inTransaction(async (tx) => {
            const locked = await tx.query<ImportRowDb>(
              `SELECT import_id, legal_entity_id, row_no, raw, person_id, contract_id,
                      entry_date::text AS entry_date, to_char(in_at, 'HH24:MI') AS in_at,
                      to_char(out_at, 'HH24:MI') AS out_at, seconds, verdict, error_codes,
                      existing_record_id, existing_record_source, result_outcome, result_code, result_record_id
                 FROM timesheet_import_row
                WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3 FOR UPDATE`,
              [importId, stored.row_no, legalEntityId],
            )
            const row = locked.rows[0]
            if (!row || row.result_outcome !== null) return
            if (row.verdict === 'reject') {
              await tx.query(
                `UPDATE timesheet_import_row SET result_outcome = 'rejected', result_code = $4, applied_at = now()
                  WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                [importId, row.row_no, legalEntityId, row.error_codes[0] ?? null],
              )
              return
            }
            const evaluation = await evaluateRow(row, mapping, header.default_reason_code_id,
              header.default_note, scope, tx)
            if (evaluation.row.verdict === 'reject') {
              await tx.query(
                `UPDATE timesheet_import_row
                    SET verdict = 'reject', error_codes = $4, result_outcome = 'rejected',
                        result_code = $5, applied_at = now()
                  WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                [importId, row.row_no, legalEntityId, evaluation.row.error_codes, evaluation.row.error_codes[0] ?? null],
              )
              return
            }
            if (evaluation.row.verdict === 'unchanged') {
              await tx.query(
                `UPDATE timesheet_import_row SET result_outcome = 'unchanged', result_record_id = $4, applied_at = now()
                  WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                [importId, row.row_no, legalEntityId, evaluation.row.existing?.id ?? null],
              )
              return
            }
            const writeContext: ManualEntryWriteContext = {
              ...ctx,
              legalEntityId,
              scope,
              provenance: 'timesheet_import',
              importAudit: { importId, rowNo: row.row_no },
            }
            let recordId: string | null = null
            let outcome: 'created' | 'updated'
            if (evaluation.row.verdict === 'create' && evaluation.writeInput) {
              const result = await createGridService().manualEntry(evaluation.writeInput, writeContext)
              recordId = result.record.id
              outcome = 'created'
            } else if (evaluation.row.verdict === 'update' && evaluation.row.existing && evaluation.adjustmentInput) {
              const current = await existingAttendanceById(evaluation.row.existing.id, legalEntityId, tx)
              if (!current) {
                await tx.query(
                  `UPDATE timesheet_import_row SET result_outcome = 'rejected', result_code = 'device_attendance_exists', applied_at = now()
                    WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                  [importId, row.row_no, legalEntityId],
                )
                return
              }
              const adjustInput: AdjustRecordInput = {
                ...evaluation.adjustmentInput,
                expected_version: current.version,
              }
              const result = await createGridService().adjust(current.id, adjustInput, writeContext)
              recordId = result.record.id
              outcome = 'updated'
            } else {
              throw new Error(`timesheet row ${row.row_no} has no writable proposal`)
            }
            await tx.query(
              `UPDATE timesheet_import_row
                  SET person_id = $4, contract_id = $5, entry_date = $6::date,
                      result_outcome = $7, result_record_id = $8, result_code = NULL, applied_at = now()
                WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
              [importId, row.row_no, legalEntityId, evaluation.personId, evaluation.contractId,
                evaluation.row.entry_date, outcome, recordId],
            )
          })
        } catch (error) {
          if (error instanceof DomainError) {
            const code = mapDomainError(error)
            await inTransaction((tx) => tx.query(
              `UPDATE timesheet_import_row
                  SET verdict = 'reject', error_codes = ARRAY[$4]::text[],
                      result_outcome = 'rejected', result_code = $4, applied_at = now()
                WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3
                  AND result_outcome IS NULL`,
              [importId, stored.row_no, legalEntityId, code],
            ).then(() => undefined))
          } else {
            await inTransaction((tx) => tx.query(
              `UPDATE timesheet_import_row
                  SET result_outcome = 'failed', applied_at = now()
                WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3
                  AND result_outcome IS NULL`,
              [importId, stored.row_no, legalEntityId],
            ).then(() => undefined))
          }
        }
      }

      return inTransaction(async (tx) => {
        const { rows: lockedParentRows } = await tx.query<{ status: string }>(
          'SELECT status FROM timesheet_import WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE',
          [importId, legalEntityId],
        )
        if (!lockedParentRows[0]) throw new Error(`timesheet import ${importId} does not exist`)
        if (lockedParentRows[0].status === 'confirmed') return resultFor(importId, legalEntityId, tx)
        const current = await resultFor(importId, legalEntityId, tx)
        await tx.query(
          `UPDATE timesheet_import SET status = 'confirmed', confirmed_by = $3,
                  confirmed_at = now(), counts = $4::jsonb
            WHERE id = $1 AND legal_entity_id = $2`,
          [importId, legalEntityId, ctx.actorId, JSON.stringify(current.counts)],
        )
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'timesheet_import',
          entityId: importId,
          action: 'import',
          before: { status: 'confirming' },
          after: { status: 'confirmed', counts: current.counts },
          reason: 'تأكيد استيراد كشف دوام يدوي',
          reasonCodeId: header.default_reason_code_id,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { ...current, status: 'confirmed' }
      })
    },
  }
}

async function existingAttendanceById(id: string, legalEntityId: string, tx: Tx): Promise<ExistingAttendance | null> {
  const { rows } = await tx.query<ExistingAttendance>(
    `SELECT id, source_flag, manual_in_at, manual_out_at, payable_seconds, device_seconds, times_unknown, version
       FROM attendance_record WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE`,
    [id, legalEntityId],
  )
  return rows[0] ?? null
}

function mapDomainError(error: DomainError): TimesheetRowCode {
  const code: string = error.code
  switch (code) {
    case 'OutOfScope': return 'out_of_scope'
    case DOMAIN_ERROR_CODES.ContractNotEffective: return 'no_effective_contract'
    case DOMAIN_ERROR_CODES.PeriodClosed: return 'period_closed'
    case DOMAIN_ERROR_CODES.PeriodProposed: return 'period_proposed'
    case DOMAIN_ERROR_CODES.AttendanceOverlap: return 'overlap'
    case DOMAIN_ERROR_CODES.PersonDayOver24h: return 'person_day_over_24h'
    case DOMAIN_ERROR_CODES.ReasonRequired: return 'reason_invalid'
    case DOMAIN_ERROR_CODES.AttendanceRecordExists: return 'device_attendance_exists'
    case DOMAIN_ERROR_CODES.ValidationFailed: return 'invalid_time'
    default: return 'invalid_hours'
  }
}
