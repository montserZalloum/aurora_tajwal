import * as XLSX from 'xlsx'
import type { ImportWarning, PunchRow, PunchSourceResult } from '@tajwal/contracts'
import type { FiloParser } from '../index.js'
import type { ParsedFile } from './biotime-export.parser.js'

/**
 * The BIFF8 `.xls` reader for FILO's `First In Last Out` sheet (§2.3), implemented in
 * P3-T23 on SheetJS CE 0.20.3 — the `xlsx` tarball pinned from cdn.sheetjs.com in
 * `api/package.json` (the npm-registry `xlsx@0.18.5` carries two known advisories).
 *
 * THE SHEET'S CONTRACT. The audited reference is
 * `verification-scripts/08-filo/filo_20260815.py:68-71,147-163`; `spec.md §2.3` names the
 * same facts from the product side.
 *
 * - Container: BIFF8 in OLE/CFB — the `D0 CF 11 E0 A1 B1 1A E1` signature is checked
 *   BEFORE SheetJS's format auto-detection runs, so an OOXML `.xlsx` carrying the same
 *   sheet and header is refused rather than silently accepted.
 * - Sheet name: exactly `'First In Last Out'` — no other sheet, and the workbook is refused
 *   if the sheet list is not exactly `[FILO_SHEET_NAME]`.
 * - Ten columns, in order (`FILO_HEADER` below), anchored at A1 — the header row is checked
 *   word for word at row 1, columns A:J, the way the audited reader reads row 0; a table
 *   shifted to B2 is refused. Both refusals THROW and name the failed structure, because
 *   they are facts about what the FILE claims to be, not about one row's data.
 * - Every cell is read AS TEXT and trimmed. The device writes date and time as text, not as
 *   an Excel serial — a reader that coerces to a number/Date is already wrong. With SheetJS
 *   that means `raw: false` semantics (reading `.w`, the displayed text, NEVER `.v` — no
 *   fallback: a cell without displayed text reads as empty and fails loud downstream);
 *   xlrd's own default is text already.
 * - Each data row is 1-based as the spreadsheet numbers it — the first DATA row is `2`
 *   (`source_row_no = r + 1` where `r` is the reader's own 0-based row index).
 * - `side = 'both'` when First Check In AND Last Check Out are both non-empty, `'in'` when
 *   only the first is, `'out'` when only the second is. A row with NEITHER is a rejected row
 *   (never a silent skip) — §2.2 L8's own rule: recovered or rejected, never dropped quietly.
 * - A `both`-sided row emits TWO `PunchRow`s that SHARE ONE `source_row_no` — 213 rows
 *   synthesise 214 punches (`punch.ts:656-663`).
 * - Each `PunchRow`: `punch_state` from which side is present; `punched_at_local` is the
 *   sheet's own `${date}T${time}` as a LOCAL WALL CLOCK WITH NO OFFSET (`punch.ts:355-368`) —
 *   never converted, never assumed to be UTC; `data_source: 'filo'`; `work_code`,
 *   `work_code_alias`, `temperature`, `mask`, `device_name` all `null` (the sheet carries
 *   none of them); `source_evidence: { department_code, department, name }`, where `name` is
 *   the sheet's `First Name` + `Last Name` joined with a space, empty parts dropped
 *   (`filo_20260815.py:281`) — INV-8: evidence, never a verdict, copied verbatim.
 * - `declared_window: null` always — FILO declares no window (only BioTime's row 2 does);
 *   `{from, to}` is `import_batch.window_start/end`'s job, never inferred from the rows.
 * - `warnings`: an `ImportWarning[]` for anything RECOVERED rather than rejected (an NBSP
 *   stripped from a date or clock) and for any row no `PunchRow` could be built from at all
 *   (PD-170: a warning naming the source row, counted in NEITHER `row_count` NOR
 *   `rows_rejected` — both are `ingest()`'s to compute over the rows that DID produce
 *   punches). Malformed required row text is loud through the warning, never coerced into a
 *   malformed punch.
 * - `device_serial`: the sheet carries no serial in any of its ten columns, so it is the
 *   EMPTY STRING here. `import_batch_filo_names_a_device` (0300) requires the BATCH's device
 *   to supply one, and the FILO ingest layer substitutes it
 *   (`import.service.ts`: `ctx.sourceKind === 'filo_xls' ? deviceRow.serial : row.device_serial`).
 */

export const FILO_SHEET_NAME = 'First In Last Out'

/** The sheet's ten columns, in order (`filo_20260815.py:69-71`; `spec.md:234`). */
export const FILO_HEADER = [
  'Employee ID',
  'First Name',
  'Last Name',
  'Department Code',
  'Department',
  'Date',
  'Weekday',
  'First Check In',
  'Last Check Out',
  'Total Time',
] as const

/** A source row no `PunchRow` could be built from at all — the same code and the same
 *  PD-170 meaning `biotime-export.parser.ts` gives it: carried ONLY as a warning. */
const ROW_UNPARSEABLE_CODE = 'row_unparseable'
/** An NBSP was stripped before the text was read — `biotime-export.parser.ts`'s code. */
const NBSP_RECOVERED_CODE = 'nbsp_recovered'

const NBSP = ' '
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
/** HH:MM or HH:MM:SS, range-checked — «25:61» is malformed, not a clock to be coerced. */
const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/

/** The OLE/CFB container signature every BIFF8 `.xls` opens with. Anything else — an OOXML
 *  `.xlsx` (`PK\x03\x04`), HTML, a CSV — is refused BEFORE SheetJS's format auto-detection
 *  can accept it: this reader's contract is BIFF8, and a silently auto-detected format is a
 *  reader answering about a file it never agreed to read. */
const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

/** A real Gregorian calendar date, checked on the COMPONENTS alone — no `Date` is ever
 *  built, because building one attaches a timezone to a wall clock that carries none. */
function isGregorianDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const max = month === 2 && leap ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0)
  return day <= max
}

function warningAr(en: string): string {
  // No phase-3 Arabic copy is registered anywhere yet — the same placeholder
  // `biotime-export.parser.ts` uses, naming the same fact rather than a blank string.
  return `تنبيه أثناء الاستيراد: ${en}`
}

/** The DISPLAYED text of one cell, trimmed — `raw: false` semantics (`.w`, never `.v`),
 *  because the device writes text and a numeric coercion is already wrong. No `.v`
 *  fallback: a cell with no displayed text reads as EMPTY, so a header cell that way fails
 *  the structural header check and a data cell that way is warned as malformed — never
 *  coerced. */
function cellText(sheet: XLSX.WorkSheet, r: number, c: number): string {
  const cell: XLSX.CellObject | undefined = sheet[XLSX.utils.encode_cell({ r, c })]
  if (cell?.w === undefined) return ''
  return cell.w.trim()
}

function stripNbsp(value: string): { value: string; hadNbsp: boolean } {
  if (!value.includes(NBSP)) return { value, hadNbsp: false }
  return { value: value.replaceAll(NBSP, '').trim(), hadNbsp: true }
}

function parseFiloXlsBuffer(buffer: Buffer): { result: PunchSourceResult; physical_rows: number } {
  // Structural refusal, the container: BIFF8 lives in an OLE/CFB file, so the signature is
  // checked before SheetJS's format auto-detection can accept an OOXML `.xlsx` (or anything
  // else) carrying the same sheet and header.
  if (buffer.length < CFB_SIGNATURE.length || !CFB_SIGNATURE.every((byte, i) => buffer[i] === byte)) {
    throw new Error(
      'filo-xls: the file is not a BIFF8 .xls workbook — the OLE/CFB container signature ' +
        '(D0 CF 11 E0 A1 B1 1A E1) is absent',
    )
  }

  const workbook = XLSX.read(buffer, { type: 'buffer' })

  // Structural refusal, the sheet list: exactly one sheet, exactly this name.
  if (workbook.SheetNames.length !== 1 || workbook.SheetNames[0] !== FILO_SHEET_NAME) {
    throw new Error(
      `filo-xls: the workbook's sheet list is ${JSON.stringify(workbook.SheetNames)}; ` +
        `the FILO export is exactly one sheet named '${FILO_SHEET_NAME}'`,
    )
  }

  const sheet = workbook.Sheets[FILO_SHEET_NAME]
  if (!sheet?.['!ref']) {
    throw new Error(`filo-xls: the '${FILO_SHEET_NAME}' sheet is empty — it has no header row`)
  }
  const range = XLSX.utils.decode_range(sheet['!ref'])

  // Structural refusal, the header: ten columns, word for word, in order, anchored at A1 —
  // by POSITION, never by trusting whatever text sits in the row. The audited reader
  // (`filo_20260815.py:147-163`) reads row 0 and exactly ten columns, so a table shifted to
  // B2 is not the FILO export.
  if (range.s.r !== 0 || range.s.c !== 0) {
    throw new Error(
      `filo-xls: the header must occupy row 1, columns A:J, but the used range starts at ` +
        `${XLSX.utils.encode_cell({ r: range.s.r, c: range.s.c })} — the sheet does not match the declared FILO contract`,
    )
  }
  const header = FILO_HEADER.map((_, c) => cellText(sheet, range.s.r, range.s.c + c))
  const columnCount = range.e.c - range.s.c + 1
  if (columnCount !== FILO_HEADER.length || header.some((cell, i) => cell !== FILO_HEADER[i])) {
    throw new Error(
      `filo-xls: the header row does not match the declared FILO contract — expected ` +
        `${JSON.stringify(FILO_HEADER)}, got ${JSON.stringify(header)}`,
    )
  }

  const warnings: ImportWarning[] = []
  const rows: PunchRow[] = []

  for (let r = range.s.r + 1; r <= range.e.r; r += 1) {
    const sourceRowNo = r + 1
    const cells = FILO_HEADER.map((_, c) => cellText(sheet, r, range.s.c + c))
    const [badge, firstName, lastName, deptCode, dept, rawDate, , rawClockIn, rawClockOut] =
      cells as [string, string, string, string, string, string, string, string, string, string]

    const date = stripNbsp(rawDate)
    const clockIn = stripNbsp(rawClockIn)
    const clockOut = stripNbsp(rawClockOut)
    if (date.hadNbsp || clockIn.hadNbsp || clockOut.hadNbsp) {
      warnings.push({
        code: NBSP_RECOVERED_CODE,
        message_ar: warningAr(`تمت إزالة مسافة غير فاصلة من الصف ${sourceRowNo}`),
        message_en: `row ${sourceRowNo}: a non-breaking space was stripped from a cell before parsing; the punch was recorded`,
        source_row_no: sourceRowNo,
        detail: { corruption: 'nbsp' },
      })
    }

    const dateMatch = DATE_RE.exec(date.value)
    if (
      !dateMatch ||
      !isGregorianDate(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]))
    ) {
      // No trustworthy date means no `punched_at_local` at all — loud, never coerced. This
      // covers BOTH an unrecognised shape and a well-shaped impossibility («2026-02-30»);
      // the calendar check runs on the components, never through a timezone-bearing `Date`.
      warnings.push({
        code: ROW_UNPARSEABLE_CODE,
        message_ar: warningAr(`تعذر تفسير تاريخ الصف ${sourceRowNo}`),
        message_en: `row ${sourceRowNo}: unrecognised or impossible date '${date.value}'`,
        source_row_no: sourceRowNo,
        detail: { date: date.value },
      })
      continue
    }

    if (badge === '') {
      // The badge is required row text: it is `raw_badge`, half of the punch's identity.
      warnings.push({
        code: ROW_UNPARSEABLE_CODE,
        message_ar: warningAr(`الصف ${sourceRowNo} بلا رقم موظف`),
        message_en: `row ${sourceRowNo}: the Employee ID cell is empty`,
        source_row_no: sourceRowNo,
        detail: { date: date.value },
      })
      continue
    }

    if (clockIn.value === '' && clockOut.value === '') {
      // §2.2 L8's own rule: a row with NEITHER time is rejected with a warning naming its
      // source row — never a silent drop.
      warnings.push({
        code: ROW_UNPARSEABLE_CODE,
        message_ar: warningAr(`لا بصمة دخول ولا خروج في الصف ${sourceRowNo}`),
        message_en: `row ${sourceRowNo}: neither First Check In nor Last Check Out carries a clock`,
        source_row_no: sourceRowNo,
        detail: { badge, date: date.value },
      })
      continue
    }

    const sourceEvidence = {
      department_code: deptCode,
      department: dept,
      name: [firstName, lastName].filter((part) => part !== '').join(' '),
    }
    const base = {
      device_serial: '',
      device_name: null,
      raw_badge: badge,
      work_code: null,
      work_code_alias: null,
      temperature: null,
      mask: null,
      data_source: 'filo',
      source_evidence: sourceEvidence,
      source_row_no: sourceRowNo,
    } as const

    const sides = [
      { clock: clockIn.value, punch_state: 'check_in', label: 'First Check In' },
      { clock: clockOut.value, punch_state: 'check_out', label: 'Last Check Out' },
    ] as const
    for (const side of sides) {
      if (side.clock === '') continue
      if (!CLOCK_RE.test(side.clock)) {
        // A malformed clock becomes a warning and NO punch on that side — a malformed
        // punch would be a fabricated wall clock, which is worse than a named gap.
        warnings.push({
          code: ROW_UNPARSEABLE_CODE,
          message_ar: warningAr(`تعذر تفسير وقت الصف ${sourceRowNo}`),
          message_en: `row ${sourceRowNo}: unrecognised ${side.label} clock '${side.clock}'`,
          source_row_no: sourceRowNo,
          detail: { column: side.label, clock: side.clock },
        })
        continue
      }
      rows.push({
        ...base,
        punched_at_local: `${date.value}T${side.clock}`,
        punch_state: side.punch_state,
      })
    }
  }

  // `physical_rows` is the used worksheet's row count — the A1:J1 header plus EVERY used
  // data row, whether that row emitted zero, one, or two punches (PD-341). Only this file
  // ever saw the worksheet range; `PunchSourceResult` has no channel for the count, so
  // `parseFiloXlsFile` carries it to production alongside the result.
  return {
    result: { rows, declared_window: null, warnings },
    physical_rows: range.e.r - range.s.r + 1,
  }
}

function parseFiloXls(buffer: Buffer): PunchSourceResult {
  return parseFiloXlsBuffer(buffer).result
}

export function createFiloXlsParser(): FiloParser {
  return { parse: parseFiloXls }
}

/**
 * PD-341/P3-T34 — the PRODUCTION entry point `import.service.ts` wires: the SAME reader
 * `createFiloXlsParser().parse()` exposes (the CRITICAL barrel contract is untouched), plus
 * the two things `PunchSourceResult` cannot carry and only this file knows:
 *
 * - `physical_rows`: the used worksheet-row count above, computed where the range is known.
 * - `batch_error`: a STRUCTURAL refusal (the container, the sheet list, the header) THROWS
 *   from `parseFiloXlsBuffer` — the unit contract `filo-verification-unit.spec.ts` pins —
 *   but a production upload answers with `ParsedFile`'s own failure vocabulary instead: the
 *   throw is rendered as `batch_error`, so `upload()`'s existing batch_error branch writes
 *   the same `'failed'` batch a malformed BioTime file gets (the bytes already retained,
 *   AD-3), and `rerun()`'s reparse turns the same `batch_error` into its existing 422
 *   `parse_failed` envelope before any batch/punch write.
 */
export function parseFiloXlsFile(buffer: Buffer): ParsedFile {
  try {
    const { result, physical_rows } = parseFiloXlsBuffer(buffer)
    return { result, physical_rows, batch_error: null }
  } catch (error) {
    return {
      result: { rows: [], declared_window: null, warnings: [] },
      physical_rows: 0,
      batch_error: error instanceof Error ? error.message : String(error),
    }
  }
}
