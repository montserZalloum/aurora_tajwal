import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type MapTimesheetImportInput,
  type SegmentInput,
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
import { normalizeName } from '../../../kernel/identity/onboarding/mobilization.preview.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { createGridService } from '../index.js'
import { readTimesheetTabularFile, type TimesheetTabularFile } from '../ingestion/import-template-reader.js'
import { checkManualWrite, type ManualWriteInput, type ManualWriteRefusal } from '../grid/manual-write-rules.js'
import type { ManualEntryWriteContext } from '../grid/manual-entry.service.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { composeSegmentInput } from '../segments/segment-compose.js'
import { putRecordSegments } from '../segments/segment-write.service.js'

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
  payable_seconds: number
  device_seconds: number
  version: number
}

type RowEvaluation = {
  row: TimesheetImportPreviewRow
  personId: string | null
  contractId: string | null
  reasonCodeId: string | null
  note: string | null
  /**
   * R11: ONE ROW IS ONE SEGMENT, and it is the only thing a row can be. The old shape carried a
   * `ManualEntryInput` and an `AdjustRecordInput` side by side because a row used to be either
   * a clock pair OR an hour total, and the verdict chose which pipeline ran it. There is one
   * pipeline now (WS-D1's segment API) and one unit, so a row carries a segment and the group
   * carries the SET.
   */
  segment: SegmentInput | null
  /**
   * The same pair composed to INSTANTS, as ISO strings — the same shape `composeFromTo` and
   * `ManualWriteInterval.inAt` already use, so nothing on this path re-formats a timestamp.
   */
  composed: { inAt: string; outAt: string; seconds: number } | null
  existing: ExistingAttendance | null
  /** What the day holds right now. The GROUP compares against this, not the single row. */
  heldSegments: Array<{ inAt: string; outAt: string }>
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
    // R11: the two spellings of a segment that crosses midnight. `ends_next_day` is R1's flag
    // and the only way to say 24 h; `out_date` is the shape a real export has, where the OUT
    // sits in its own date column. Both are offered because both occur in the field, and
    // `hours` is DELIBERATELY ABSENT — see TIMESHEET_IMPORT_FIELDS in the contracts.
    ['out_date', ['تاريخ الخروج', 'خروج تاريخ', 'out date', 'out_date']],
    ['ends_next_day', ['ينتهي في اليوم التالي', 'ينتهي غدا', 'ends next day', 'ends_next_day']],
    ['reason_code', ['السبب', 'reason']],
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

/**
 * R11: the `ends_next_day` column, read the way a spreadsheet writes booleans.
 *
 * The value is a CELL, not a boolean — an export carries `TRUE`, `1`, `نعم`, a checkbox's
 * boolean, or nothing at all — so anything that is not plainly false, empty or `0` is a yes.
 * A cell that cannot be read at all is NOT a yes: a row must never acquire a 24 h segment
 * because its flag column said something this parser did not understand.
 */
function parseFlag(display: string, raw: unknown): boolean {
  const text = display.trim()
  if (raw === true) return true
  if (text === '') return false
  if (/^(0|false|no|لا|否)$/i.test(text)) return false
  return /^(1|true|yes|y|نعم|صح|ص|✓|✔)$/i.test(text)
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
    reason_invalid: 'اكتب اسم السبب كما يظهر في القائمة',
    reason_ambiguous: 'اسم السبب يطابق أكثر من سبب؛ اختر سبباً واحداً من القائمة',
    device_attendance_exists: 'يوجد سجل مرتبط بالبصمة؛ صحّحه من شاشة مراجعة البصمة',
    daily_sheet_immutable: 'اعتمد العميل هذا الكشف نهائياً، ولا يمكن تعديل بيانات الحضور بعد الاعتماد.',
    adjust_permission: 'لا تملك صلاحية تعديل سجل دوام موجود',
  }
  return labels[code] ?? code
}

function refusalCode(refusal: ManualWriteRefusal): TimesheetRowCode {
  switch (refusal.code) {
    case DOMAIN_ERROR_CODES.DailySheetImmutable: return 'daily_sheet_immutable'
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

type ReasonResolution = { kind: 'matched'; id: string } | { kind: 'unknown' | 'ambiguous' }

async function reasonFor(name: string, legalEntityId: string, tx: Tx): Promise<ReasonResolution> {
  const { rows } = await tx.query<{ id: string; name_ar: string }>(
    `SELECT id, name_ar FROM reason_code
      WHERE domain = 'attendance_correction' AND legal_entity_id = $1 AND retired_at IS NULL`,
    [legalEntityId],
  )
  const normalized = normalizeName(name)
  const matches = rows.filter((row) => normalizeName(row.name_ar) === normalized)
  if (matches.length > 1) return { kind: 'ambiguous' }
  if (matches.length === 1 && matches[0]) return { kind: 'matched', id: matches[0].id }
  return { kind: 'unknown' }
}

async function existingAttendance(contractId: string, date: string, legalEntityId: string, tx: Tx): Promise<ExistingAttendance | null> {
  const { rows } = await tx.query<ExistingAttendance>(
    `SELECT id, source_flag, payable_seconds, device_seconds, version
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date AND legal_entity_id = $3`,
    [contractId, date, legalEntityId],
  )
  return rows[0] ?? null
}

/**
 * The day's CURRENT segments, as the effective-segment predicate defines them (R3/R7) — the
 * same reader the grid uses, so «what the day holds now» cannot mean two things.
 *
 * READ WITHIN THE CALLER'S TRANSACTION, unlike `loadEffectiveSegments`, because the confirm
 * loop holds a `FOR UPDATE` on the import row and re-derives the verdict from it: comparing a
 * re-import against a snapshot taken outside the lock is how a second confirm of the same file
 * races its own first pass.
 */
async function daySegments(
  contractId: string,
  date: string,
  legalEntityId: string,
  tx: Tx,
): Promise<Array<{ inAt: string; outAt: string }>> {
  const { rows } = await tx.query<{ in_at: Date; out_at: Date }>(
    `SELECT p.in_at, p.out_at
       FROM punch_pair p
      WHERE p.employment_contract_id = $1
        AND p.entry_date = $2::date
        AND p.legal_entity_id = $3
        AND ${effectiveSegmentPredicateForDay('p')}
   ORDER BY p.in_at, p.out_at`,
    [contractId, date, legalEntityId],
  )
  return rows.map((row) => ({ inAt: row.in_at.toISOString(), outAt: row.out_at.toISOString() }))
}

/**
 * R11: AN UNCHANGED ROW IS ONE WHOSE CLOCKS EQUAL THE DAY'S CURRENT TYPED SEGMENTS.
 *
 * NOT SECONDS. The old comparison asked «does this total match the stored payable_seconds?»,
 * which was the only question a totals row could answer. With segments, the honest question is
 * whether the day already holds THESE instants — a re-import of a night shift is unchanged when
 * `22:00 → 06:00` is already the day's segment, whatever the day happens to total.
 *
 * A day with NO segments never matches. Every live attendance row is segment-backed after the
 * immediate cut-over.
 */
function segmentsEqualDay(
  proposed: ReadonlyArray<{ inAt: string; outAt: string }>,
  existing: ReadonlyArray<{ inAt: string; outAt: string }>,
): boolean {
  if (proposed.length !== existing.length) return false
  // BOTH SIDES GO THROUGH `toInstant`, and the reason is not tidiness: the composed instants
  // arrive as `2026-08-30T08:00:00+03:00` (Amman offset, from `composeFromTo`) while Postgres
  // hands back a `timestamptz` that `toISOString()` renders in UTC. Those are the same instant
  // and two different strings, so a bare `===` reports every re-import as a change — which is
  // precisely the `unchanged` verdict R11 depends on, failing open into a pointless rewrite of an
  // identical day.
  const left = proposed
    .map((segment) => ({ inAt: toInstant(segment.inAt), outAt: toInstant(segment.outAt) }))
    .toSorted((a, b) => a.inAt.localeCompare(b.inAt))
  const right = existing
    .map((segment) => ({ inAt: toInstant(segment.inAt), outAt: toInstant(segment.outAt) }))
    .toSorted((a, b) => a.inAt.localeCompare(b.inAt))
  return left.every(
    (segment, index) =>
      segment.inAt === right[index]?.inAt && segment.outAt === right[index]?.outAt,
  )
}

/** One timestamp in the one form every comparison on this path uses. */
function toInstant(value: string): string {
  return new Date(value).toISOString()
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
  const outDateCell = cellValue(row.raw, mapping, 'out_date')
  const endsNextDayCell = cellValue(row.raw, mapping, 'ends_next_day')
  const inAt = inCell.display.trim() ? parseTime(inCell.display, inCell.raw) : null
  const outAt = outCell.display.trim() ? parseTime(outCell.display, outCell.raw) : null
  const hasIn = inCell.display.trim() !== ''
  const hasOut = outCell.display.trim() !== ''

  if (!employeeNumber) errorCodes.push('unknown_employee')
  if (!entryDate) errorCodes.push('invalid_date')
  // R11: A ROW NEEDS TWO CLOCKS. `hours` is no longer a field, so a row carrying only a total —
  // or only an IN, which is evidence waiting for a supervisor rather than a segment (R1) — is
  // `invalid_time` and says so in the same words as every other bad clock.
  if (!hasIn || !hasOut || inAt === null || outAt === null) errorCodes.push('invalid_time')

  // R11/R1: the two spellings of «this segment ends on the next day». `ends_next_day` is the
  // flag proper, and `out_date` is the export shape that carries the same fact in its own column.
  // An `out_date` EQUAL to the entry date states nothing, so it is not read as a crossing —
  // otherwise every file that repeats the date would be refused.
  const outDateText = outDateCell.display.trim()
  const outDate = outDateText ? parseDate(outDateCell.display, outDateCell.raw) : null
  const endsNextDay = parseFlag(endsNextDayCell.display, endsNextDayCell.raw) ||
    (outDate !== null && entryDate !== null && outDate > entryDate)

  let segment: SegmentInput | null = null
  let composed: RowEvaluation['composed'] = null
  if (inAt !== null && outAt !== null) {
    segment = { in_at: inAt, out_at: outAt, ...(endsNextDay ? { ends_next_day: true } : {}) }
    const composedSegment = composeSegmentInput(entryDate ?? '1970-01-01', segment)
    composed = {
      inAt: composedSegment.inAt,
      outAt: composedSegment.outAt,
      seconds: composedSegment.deviceSeconds,
    }
  }
  // R1, and the reason it is checked HERE rather than left to the segment schema:
  // «the only spelling of a 24 h segment is equal clocks PLUS `ends_next_day = true`». Without
  // the flag, `composeFromTo` reads an OUT that is not after its IN as «the next morning», so
  // `06:00 → 06:00` would quietly become a 24 h day that never said it was one — the same
  // inference R1 exists to make impossible, reached by a different door. An absent flag is not
  // a refusal to work late; it is a missing half of a statement, and the row says so.
  if (inAt !== null && outAt !== null && inAt === outAt && !endsNextDay) errorCodes.push('invalid_time')
  const proposedSeconds = composed?.seconds ?? null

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
  const reasonResolution = rowReasonCode ? await reasonFor(rowReasonCode, scope.principal.legalEntityId, tx) : null
  if (reasonResolution?.kind === 'unknown') errorCodes.push('reason_invalid')
  if (reasonResolution?.kind === 'ambiguous') errorCodes.push('reason_ambiguous')
  const reasonCodeId = reasonResolution?.kind === 'matched' ? reasonResolution.id : defaultReasonCodeId
  const rowNote = cellValue(row.raw, mapping, 'note').display.trim()
  const note = rowNote || defaultNote

  let existing: ExistingAttendance | null = null
  let heldSegments: Array<{ inAt: string; outAt: string }> = []
  if (person && entryDate && typeof contract === 'object') {
    existing = await existingAttendance(contract.id, entryDate, scope.principal.legalEntityId, tx)
    heldSegments = await daySegments(contract.id, entryDate, scope.principal.legalEntityId, tx)

    if (existing && ['آلي', 'مصلح', 'مرحّل'].includes(existing.source_flag)) {
      errorCodes.push('device_attendance_exists')
    }
    // Replacing the segment set on an existing day requires the permission used by `PUT
    // /attendance/{id}/segments` (`attendance.adjustment.create`).
    if (existing && !scope.principal.permissions.includes('attendance.adjustment.create')) {
      errorCodes.push('adjust_permission')
    }

    if (composed) {
      const manualCheck: ManualWriteInput = {
        contract_id: contract.id,
        entry_date: entryDate,
        mode: existing ? 'adjust' : 'create',
        ...(existing ? { record_id: existing.id } : {}),
        interval: { in_at: inAt as string, out_at: outAt as string, inAt: composed.inAt, outAt: composed.outAt, seconds: composed.seconds },
        reason_code_id: reasonCodeId,
        note,
      }
      const refusals = await checkManualWrite(tx, scope, manualCheck)
      errorCodes.push(...refusals.map(refusalCode))
    }
  }

  const uniqueCodes = [...new Set(errorCodes)]
  const hasHardError = uniqueCodes.length > 0
  // The verdict is the GROUP's, decided by `applyGroupVerdicts` (a split shift is one write);
  // a lone row is its own group, so the same comparison answers it here.
  const same = existing !== null && composed !== null && segmentsEqualDay([composed], heldSegments)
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
      in_at: timeText(heldSegments[0]?.inAt ?? null),
      out_at: timeText(heldSegments.at(-1)?.outAt ?? null),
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
    segment,
    composed,
    existing,
    heldSegments,
  }
}

/**
 * THE WRITE UNIT, R11: ONE EMPLOYEE-DAY IS ONE WRITE CARRYING THE WHOLE SET.
 *
 * Several rows for one employee and one date are a SPLIT SHIFT, not a conflict — that is the
 * ordinary shape of a day with a lunch break, and the segment API takes the set in one call
 * precisely so a supervisor does not have to invent a second write path for it. The grouping
 * key is therefore the employee-day, and the rows inside it are the segments.
 */
function groupByEmployeeDay(evaluations: readonly RowEvaluation[]): Map<string, RowEvaluation[]> {
  const groups = new Map<string, RowEvaluation[]>()
  for (const evaluation of evaluations) {
    if (!evaluation.personId || !evaluation.row.entry_date) continue
    const key = `${evaluation.personId}\u0000${evaluation.row.entry_date}`
    const bucket = groups.get(key)
    if (bucket) bucket.push(evaluation)
    else groups.set(key, [evaluation])
  }
  return groups
}

/**
 * R11: THE DUPLICATE KEY IS `(employee, date, in)` — the same IN clock on the same employee-day
 * is the same segment typed twice.
 *
 * It is NOT the employee-day, which is what the old file rejected: that rule made a split
 * shift unimportable, because the second segment of every split shift looked like a duplicate of
 * the first. Two rows with DIFFERENT IN clocks on one day are a shift; two rows with the SAME
 * one are a copy, and the copy is refused because silently keeping one of them would leave the
 * supervisor believing two things were imported.
 */
function markDuplicateRows(evaluations: readonly RowEvaluation[]): void {
  const byIn = new Map<string, RowEvaluation[]>()
  for (const evaluation of evaluations) {
    if (!evaluation.personId || !evaluation.row.entry_date) continue
    if (evaluation.row.proposed.in_at === null) continue
    const key = `${evaluation.personId}\u0000${evaluation.row.entry_date}\u0000${evaluation.row.proposed.in_at}`
    const bucket = byIn.get(key)
    if (bucket) bucket.push(evaluation)
    else byIn.set(key, [evaluation])
  }
  for (const copies of byIn.values()) {
    if (copies.length < 2) continue
    for (const copy of copies) {
      copy.row.verdict = 'reject'
      copy.row.error_codes = [...new Set([...copy.row.error_codes, 'duplicate_row'])] as TimesheetRowCode[]
      copy.row.error_message_ar = copy.row.error_codes.map(rowMessage).join('؛ ')
    }
  }
}

/**
 * The verdict belongs to the GROUP, because the write does.
 *
 * A split shift is written as one set, so «is this day unchanged?» is a question about the SET
 * against the day's segments, never about one row against the day. Two rows that each look
 * unchanged against a two-segment day would together be a shorter day, and two rows that each
 * look changed against a one-segment day may together be the very two segments it already
 * holds. Both mistakes are impossible once the comparison is made once, over the group.
 */
function applyGroupVerdicts(groups: Map<string, RowEvaluation[]>): void {
  for (const rows of groups.values()) {
    const writable = rows.filter((row) => row.row.verdict !== 'reject' && row.composed !== null)
    const lead = writable[0]
    if (!lead) continue
    const held = lead.heldSegments
    const existing = lead.existing
    const same = existing !== null && segmentsEqualDay(writable.map((row) => row.composed!), held)
    const verdict: TimesheetImportPreviewRow['verdict'] = same
      ? 'unchanged'
      : existing
        ? 'update'
        : 'create'
    for (const row of writable) row.row.verdict = verdict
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
        if (!fields.has('employee_number') || !fields.has('date') || !fields.has('in') || !fields.has('out')) {
          // R11: `hours` IS NOT AN ALTERNATIVE TO CLOCKS ANY MORE, so the refusal names the fix
          // rather than offering a field that no longer exists. A file that carries only hours
          // is told, in Arabic, exactly what to send instead — it is not silently accepted with
          // zeroes, which is what D6 («the future timesheet import does not accept hours-only
          // attendance») exists to prevent.
          const hasClocks = fields.has('in') && fields.has('out')
          fail(
            DOMAIN_ERROR_CODES.ImportPreviewInvalid,
            hasClocks
              ? 'اربط رقم الموظف والتاريخ ووقت الدخول ووقت الخروج'
              : 'عمود الساعات لم يعد مقبولًا — أرسل وقت الدخول ووقت الخروج لكل صف',
            hasClocks
              ? 'map employee number, date, in and out'
              : 'the hours column is no longer accepted — send an in and an out time for every row',
            422,
          )
        }
        await tx.query('UPDATE timesheet_import SET mapping = $2::jsonb WHERE id = $1', [importId, JSON.stringify(mapping)])
        const storedRows = await loadRows(importId, scope.principal.legalEntityId, tx)
        const evaluations: RowEvaluation[] = []
        for (const row of storedRows) {
          evaluations.push(await evaluateRow(row, mapping, parent.default_reason_code_id,
            parent.default_note, scope, tx))
        }

        const groups = groupByEmployeeDay(evaluations)
        markDuplicateRows(evaluations)
        applyGroupVerdicts(groups)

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
      // R11: THE FILE IS APPLIED ONE EMPLOYEE-DAY AT A TIME, NOT ONE ROW AT A TIME.
      //
      // `PUT /attendance/{id}/segments` REPLACES the day's typed set — it supersedes what was
      // there and stands the request in its place. A per-row loop would therefore turn a split
      // shift into «row 1 creates the day, row 2 replaces it with only row 2», and the first
      // segment would vanish while both rows reported success. Grouping here is not tidiness: it
      // is what makes the write mean what the file says.
      const dayGroups = new Map<string, ImportRowDb[]>()
      for (const stored of rows) {
        if (stored.result_outcome !== null) continue
        // A row with no contract or no date has nothing to key a day on — it was rejected at
        // preview, and it gets its own group so it is settled on its own rather than dragging a
        // real day down with it.
        const key = stored.contract_id && stored.entry_date
          ? `${stored.contract_id}\u0000${stored.entry_date}`
          : `row:${stored.row_no}`
        const bucket = dayGroups.get(key)
        if (bucket) bucket.push(stored)
        else dayGroups.set(key, [stored])
      }

      for (const group of dayGroups.values()) {
        try {
          await inTransaction(async (tx) => {
            const locked = await tx.query<ImportRowDb>(
              `SELECT import_id, legal_entity_id, row_no, raw, person_id, contract_id,
                      entry_date::text AS entry_date, to_char(in_at, 'HH24:MI') AS in_at,
                      to_char(out_at, 'HH24:MI') AS out_at, seconds, verdict, error_codes,
                      existing_record_id, existing_record_source, result_outcome, result_code, result_record_id
                 FROM timesheet_import_row
                WHERE import_id = $1 AND legal_entity_id = $2
                  AND row_no = ANY($3::int[])
                ORDER BY row_no
                FOR UPDATE`,
              [importId, legalEntityId, group.map((row) => row.row_no)],
            )
            const lockedRows = locked.rows.filter((row) => row.result_outcome === null)
            if (lockedRows.length === 0) return

            // Re-derived under the lock, not trusted from the preview: another confirm of the same
            // file may have written this day since, and the verdict has to be about the day as it
            // stands now or the idempotency answer is a lie.
            const evaluations: RowEvaluation[] = []
            for (const row of lockedRows) {
              evaluations.push(await evaluateRow(row, mapping, header.default_reason_code_id,
                header.default_note, scope, tx))
            }
            const dayGroup = groupByEmployeeDay(evaluations)
            markDuplicateRows(evaluations)
            applyGroupVerdicts(dayGroup)
            // A group keyed `row:` is a single row that never got a contract or a date — it was
            // rejected at preview, `groupByEmployeeDay` skips it, and its own `reject` stands.

            const rejected = evaluations.filter((evaluation) => evaluation.row.verdict === 'reject')
            const writable = evaluations.filter(
              (evaluation) => evaluation.row.verdict !== 'reject' && evaluation.segment !== null,
            )
            for (const evaluation of rejected) {
              await tx.query(
                `UPDATE timesheet_import_row
                    SET person_id = $4, contract_id = $5, entry_date = $6::date,
                        verdict = 'reject', error_codes = $7,
                        result_outcome = 'rejected', result_code = $8, applied_at = now()
                  WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                [importId, evaluation.row.row_no, legalEntityId, evaluation.personId, evaluation.contractId,
                  evaluation.row.entry_date, evaluation.row.error_codes, evaluation.row.error_codes[0] ?? null],
              )
            }
            if (writable.length === 0) return

            const unchanged = writable.filter((evaluation) => evaluation.row.verdict === 'unchanged')
            for (const evaluation of unchanged) {
              await tx.query(
                `UPDATE timesheet_import_row SET result_outcome = 'unchanged', result_record_id = $4, applied_at = now()
                  WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                [importId, evaluation.row.row_no, legalEntityId, evaluation.row.existing?.id ?? null],
              )
            }
            const toWrite = writable.filter((evaluation) => evaluation.row.verdict !== 'unchanged')
            if (toWrite.length === 0) return

            const lead = toWrite[0]
            // `toWrite` is non-empty here (the guard above returned otherwise), but the filter
            // that built it does not narrow the element type, and a group with no lead row has no
            // set to write — refusing it beats writing `undefined` segments.
            if (!lead) return
            const writeContext: ManualEntryWriteContext = {
              ...ctx,
              legalEntityId,
              scope,
              provenance: 'timesheet_import',
              importAudit: { importId, rowNo: lead.row.row_no },
            }
            // The SET, in the order the file states it — a supervisor reads a split shift top to
            // bottom, and the segment API orders by start anyway, so the file's order is the one
            // that survives into the refusal message when a pair is out of order.
            const segments = toWrite
              .map((evaluation) => evaluation.segment)
              .filter((segment): segment is SegmentInput => segment !== null)
            const reasonCodeId = lead.reasonCodeId ?? header.default_reason_code_id
            const recordId = lead.row.existing
              ? await applySegmentSet(lead.row.existing.id, segments, reasonCodeId, lead.note,
                  writeContext, legalEntityId)
              : await applySegmentCreate(segments, reasonCodeId, lead.note, lead.contractId,
                  lead.row.entry_date, writeContext)
            const outcome = lead.row.existing ? 'updated' : 'created'
            for (const evaluation of toWrite) {
              await tx.query(
                `UPDATE timesheet_import_row
                    SET person_id = $4, contract_id = $5, entry_date = $6::date,
                        result_outcome = $7, result_record_id = $8, result_code = NULL, applied_at = now()
                  WHERE import_id = $1 AND row_no = $2 AND legal_entity_id = $3`,
                [importId, evaluation.row.row_no, legalEntityId, evaluation.personId, evaluation.contractId,
                  evaluation.row.entry_date, outcome, recordId],
              )
            }
          })
        } catch (error) {
          if (error instanceof DomainError) {
            const code = mapDomainError(error)
            await inTransaction((tx) => tx.query(
              `UPDATE timesheet_import_row
                  SET verdict = 'reject', error_codes = ARRAY[$4]::text[],
                      result_outcome = 'rejected', result_code = $4, applied_at = now()
                WHERE import_id = $1 AND legal_entity_id = $2
                  AND row_no = ANY($3::int[]) AND result_outcome IS NULL`,
              [importId, legalEntityId, group.map((row) => row.row_no), code],
            ).then(() => undefined))
          } else {
            await inTransaction((tx) => tx.query(
              `UPDATE timesheet_import_row
                  SET result_outcome = 'failed', applied_at = now()
                WHERE import_id = $1 AND legal_entity_id = $2
                  AND row_no = ANY($3::int[]) AND result_outcome IS NULL`,
              [importId, legalEntityId, group.map((row) => row.row_no)],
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
    `SELECT id, source_flag, payable_seconds, device_seconds, version
       FROM attendance_record WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE`,
    [id, legalEntityId],
  )
  return rows[0] ?? null
}

/**
 * R11, CREATE ARM: A DAY THAT DOES NOT EXIST YET IS CREATED WITH ITS SEGMENT SET.
 *
 * WS-D1's `POST /attendance/manual` `segments[]` arm, called as a service — not as HTTP, and not
 * as a hand-rolled insert. PD-588 is the reason the call is a service call: a second pipeline
 * that happened to produce the same rows would still be a second pipeline, and the day a split
 * shift, a device collision or the money consequences disagree would be the day it showed.
 */
async function applySegmentCreate(
  segments: SegmentInput[],
  reasonCodeId: string,
  note: string | null,
  contractId: string | null,
  entryDate: string | null,
  writeContext: ManualEntryWriteContext,
): Promise<string> {
  if (contractId === null || entryDate === null) {
    throw new Error('a timesheet row with no contract and no date has no writable proposal')
  }
  const result = await createGridService().manualEntry(
    {
      contract_id: contractId,
      entry_date: entryDate,
      segments,
      reason_code_id: reasonCodeId,
      note,
      accepted_suggestion: false,
      suggested_seconds: null,
    },
    writeContext,
  )
  return result.record.id
}

/**
 * R11, UPDATE ARM: A DAY THAT ALREADY EXISTS IS SUPERSEDED THROUGH THE SEGMENT API —
 * `PUT /attendance/{id}/segments` (WS-D1), NEVER AN ADJUSTMENT.
 *
 * The orchestrator ruling for R11 is explicit: «an imported change of clocks is a segment
 * change and carries NO adjustment kind — no `correction` in the audit `after`». The old code
 * called `adjust` with `kind: 'correction'`, which both wrote a different kind of record and
 * stamped an adjustment kind into the audit trail for what is simply «the file says the day was
 * 08:00–16:00». The version is re-read here under the same lock the import row holds, because
 * `PUT …/segments` refuses a stale one rather than overwriting a supervisor who won the race.
 */
async function applySegmentSet(
  recordId: string,
  segments: SegmentInput[],
  reasonCodeId: string,
  note: string | null,
  writeContext: ManualEntryWriteContext,
  legalEntityId: string,
): Promise<string> {
  const current = await inTransaction((tx) => existingAttendanceById(recordId, legalEntityId, tx))
  // The same plain `Error` WS-D1 itself throws for a vanished record (`segment-write.service.ts`):
  // a record that cannot be read back under the import's own lock is an anomaly, not something
  // the operator did wrong, so it is NOT dressed as a row-level refusal. The confirm loop marks
  // the group `failed`, which is the honest outcome and keeps it retryable.
  if (!current) {
    throw new Error(`attendance_record ${recordId} does not exist`)
  }
  const result = await putRecordSegments(
    recordId,
    { segments, reason_code_id: reasonCodeId, note, expected_version: current.version },
    writeContext,
    legalEntityId,
    // PD-654: the import replaces the day's typed segments by hand, so it is the same act the
    // grid route performs and it answers the same question. `ManualEntryWriteContext` has carried
    // the scopes since MA-1, so this is a field the caller already had.
    writeContext.scope,
  )
  return result.record.id
}

function mapDomainError(error: DomainError): TimesheetRowCode {
  const code: string = error.code
  switch (code) {
    case DOMAIN_ERROR_CODES.DailySheetImmutable: return 'daily_sheet_immutable'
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
