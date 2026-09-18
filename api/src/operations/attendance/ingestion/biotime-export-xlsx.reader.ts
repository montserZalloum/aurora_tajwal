import * as XLSX from 'xlsx'
import { parseBioTimeText, type ParsedFile } from './biotime-export.parser.js'

/**
 * The OOXML (`.xlsx`) reader for `biotime_export` (PD-444; `spec.md` §2.2; P3-T35). The
 * customer's real export (`Transaction_July_2026.xlsx`) is a zip-based workbook, not the
 * UTF-8 text `biotime-export.parser.ts`'s `parseBioTimeText` was built to read — this file
 * bridges the two: it reads the workbook with the landed SheetJS CE 0.20.3 dependency
 * (PD-340), serialises every USED worksheet row to the exact LINE the text parser already
 * understands, and hands the joined text straight to `parseBioTimeText`. There is no
 * second parser and no second set of counts: cleaning, pairing and every downstream count
 * are the one landed text pipeline, fed from a different byte source.
 *
 * `parseImportFile()` (`import.service.ts`) is the ONE caller: it sniffs the upload with
 * `isOoxmlWorkbook` and, for `biotime_export` only, dispatches here instead of decoding the
 * bytes as UTF-8 text. `csv_upload` never reaches this file — `spec.md` §2.2 gives it the
 * same ten-column contract but not the workbook shape.
 */

/** The zip local-file-header signature every OOXML container (`.xlsx`, and any other
 *  zip-based Office format) opens with — `PK\x03\x04`, at byte offset 0. The legacy BIFF/
 *  CFB `.xls` container (`filo-xls.parser.ts`'s own signature) and plain UTF-8 text both
 *  fail this check and keep taking the existing text path unchanged; this is the ONE sniff
 *  `parseImportFile` uses to decide which reader gets the bytes. */
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const

export function isOoxmlWorkbook(bytes: Uint8Array | Buffer): boolean {
  return bytes.length >= ZIP_SIGNATURE.length && ZIP_SIGNATURE.every((byte, i) => bytes[i] === byte)
}

/** `extract.py:239`'s own gate: row 1, column A of the single worksheet must be exactly
 *  this (trimmed) or the workbook is not a BioTime export at all. */
const REQUIRED_TITLE = 'Transaction'

/** RFC-4180 quoting for one cell, the mirror of `biotime-export.parser.ts`'s own
 *  `splitCsvLine` reader: a delimiter, a quote or a line break forces quoting, and an inner
 *  quote is doubled, so `splitCsvLine` on the far end reproduces this cell exactly. */
function csvCell(value: string): string {
  // Written as four `includes` rather than one `/[",\n\r]/` regex: `permission-coverage.spec.ts`'s
  // comment stripper reads a bare `"` inside a regex literal as an opening quote and then
  // scans this file's doc comments as strings (found by the full-suite run of 18 Sep 2026).
  const needsQuoting =
    value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')
  if (needsQuoting) return `"${value.replaceAll('"', '""')}"`
  return value
}

/**
 * Serialises one worksheet row — `sheet_to_json`'s `string[]`, already widened by SheetJS
 * to the sheet's own used-column width via `defval: ''` — to the ONE line
 * `parseBioTimeText` expects (PD-444):
 *
 * - every cell blank → `''` (a blank spacer row; PD-130/PD-341 still count it in
 *   `physical_rows`, but the text parser reads a blank LINE as the section-reset it already
 *   is — no cells to lose).
 * - the ONLY non-empty cell is column A → that cell RAW, unquoted, no trailing separators.
 *   The title, the window line and every per-employee section header live in column A
 *   alone and contain commas (a name with an empty middle field, a department) that
 *   `parseBioTimeText` matches against the RAW line — `rawLine.startsWith('Employee:')`,
 *   the window regex, `EMPLOYEE_HEADER_RE`. CSV-quoting them would hand the text parser a
 *   quoted string it never agreed to unquote, corrupting the very text PD-105's fix
 *   (`Position: Position[1]`) depends on matching raw.
 * - otherwise: every cell RFC-4180-joined, so `splitCsvLine` reproduces the row's cells
 *   exactly — including a column past the declared ten, which is how CASE 3's L9 undeclared
 *   -column refusal fires through the workbook path unchanged.
 */
function serializeRow(row: readonly string[]): string {
  const nonEmpty: number[] = []
  for (let i = 0; i < row.length; i += 1) {
    if ((row[i] ?? '').trim() !== '') nonEmpty.push(i)
  }
  if (nonEmpty.length === 0) return ''
  if (nonEmpty.length === 1 && nonEmpty[0] === 0) return row[0] ?? ''
  return row.map((cell) => csvCell(cell)).join(',')
}

/**
 * May throw. Every structural refusal below — not exactly one worksheet, A1 not
 * `Transaction`, `XLSX.read` itself rejecting garbage bytes, or the line-count self-check —
 * throws a plain `Error`; `parseBioTimeWorkbook` is the one place that catches, so nothing
 * in here builds a `ParsedFile` failure shape itself.
 */
function readBioTimeWorkbook(buffer: Buffer): ParsedFile {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellNF: false, cellText: true })

  if (workbook.SheetNames.length !== 1) {
    throw new Error(
      `biotime-export-xlsx: the workbook has ${workbook.SheetNames.length} worksheet(s) ` +
        `(${JSON.stringify(workbook.SheetNames)}) — the BioTime export is exactly one sheet`,
    )
  }
  const sheetName = workbook.SheetNames[0] as string
  const sheet = workbook.Sheets[sheetName]
  if (!sheet) {
    throw new Error(`biotime-export-xlsx: the worksheet '${sheetName}' carries no data`)
  }

  const grid = XLSX.utils.sheet_to_json<string[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: true,
  })

  const a1 = (grid[0]?.[0] ?? '').trim()
  if (a1 !== REQUIRED_TITLE) {
    throw new Error(
      `biotime-export-xlsx: row 1 must be '${REQUIRED_TITLE}' (extract.py:239's own gate) — ` +
        `row 1 held ${JSON.stringify(grid[0]?.[0] ?? '')}`,
    )
  }

  const text = grid.map((row) => serializeRow(row)).join('\n')
  const parsed = parseBioTimeText(text)

  if (parsed.physical_rows !== grid.length) {
    // A reader bug, never a data fact — PD-130/PD-341's `physical_rows` is the FILE's row
    // count, and `parseBioTimeText`'s own `physical_rows` is `lines.length` over the text
    // this reader built, one line per worksheet row. The only way these can disagree is a
    // raw column-A line (the title, the window, a section header) embedding a literal
    // newline, splitting one worksheet row into more than one text line.
    throw new Error(
      `biotime-export-xlsx: serialised ${grid.length} worksheet rows into ` +
        `${parsed.physical_rows} text lines — the reader, not the file, is wrong`,
    )
  }
  return parsed
}

/**
 * `parseImportFile`'s `biotime_export` OOXML path (PD-444). Every structural refusal —
 * not exactly one worksheet, A1 not `Transaction`, unreadable zip bytes `XLSX.read` itself
 * rejects — is caught HERE and returned as `batch_error`, never thrown out of this
 * function: neither `upload()` nor `rerun()` (`import.service.ts` ~1465, ~1984) wraps this
 * dispatch branch in a try/catch — both only read `parsed.batch_error` off the return value
 * — so a throw reaching them would surface as an unhandled 500, which is loud in the wrong
 * way (INV-18 wants a `batch_error`, not a crash). `physical_rows` is `0` on every failure
 * branch, matching `filo-xls.parser.ts`'s `parseFiloXlsFile` wrapper: a workbook that fails
 * the one-worksheet check has no single sheet whose used rows would mean anything, so this
 * file never reports "the first sheet's used rows" for that case.
 */
export function parseBioTimeWorkbook(buffer: Buffer): ParsedFile {
  try {
    return readBioTimeWorkbook(buffer)
  } catch (error) {
    return {
      result: { rows: [], declared_window: null, warnings: [] },
      physical_rows: 0,
      batch_error: error instanceof Error ? error.message : String(error),
    }
  }
}
