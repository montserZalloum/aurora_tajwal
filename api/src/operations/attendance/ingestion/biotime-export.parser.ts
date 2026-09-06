import type { ImportWarning, PunchRow, PunchSourceResult, PunchSourceWindow } from '@tajwal/contracts'

/**
 * The BioTime export text parser — a TypeScript port of
 * `api/test/fixtures/corpus/extract.py:225-300`'s reading of `Transaction_July_2026.xlsx`
 * AS TEXT (row 1 `Transaction`, an optional row 2 `From <date> To <date>` window, repeated
 * per-employee section headers carrying the badge in brackets, a repeated ten-column header
 * row, and the punch rows themselves) — **NOT** a port of `analysis/scripts/
 * biotime_analysis.py`, whose section-header regex requires the literal `Position: [` and
 * therefore reproduces PD-105's defect (row 140's `Position: Position[1]` fails that match,
 * so employee `[13]`'s 43 punches are silently appended to `[12]`'s stream). See ruling #7 in
 * this lane's brief: the corrected regex is `Position:\s*\[?(?<position>[^\]]*)\]?` and the
 * badge is read out of the trailing `[…]` on the NAME with `\[([^\]]+)\]\s*$`, which — unlike
 * `extract.py`'s own `\[(\d+)\]\s*$` — also accepts the non-numeric badges every L fixture
 * uses (`l8-nbsp-1`, `l5-981`, …).
 *
 * `csv-upload.parser.ts` wraps this file because `spec.md` §2.2 gives `csv_upload` the same
 * ten-column BioTime contract; this is the one parse implementation both sources share.
 *
 * WHAT THIS FILE DECIDES, AND WHAT IT LEAVES TO `import.service.ts`. This parser turns TEXT
 * into `PunchRow[]` plus the declared window and the four L8 recoveries (NBSP, a reordered
 * text date, a name landed in the Work Code column) as `ImportWarning`s — but it does NOT
 * decide whether a punch is IN or OUT of the declared window (that is `PunchSourceRunner.
 * ingest()`'s job, over `IngestContext.declaredWindow`, because the window check applies to
 * every source the shared runner accepts and this file is only two of them). Two shapes ARE
 * whole-batch, structural refusals this parser itself raises — a header that lies about its
 * own column semantics (L1) and an undeclared eleventh column that shows up on every row
 * (L9) — because neither is a fact about one row's data; both are facts about what the FILE
 * claims its own columns are.
 */

/** `extract.py:67-68`'s `TX_COLS`, verbatim — and, per `spec.md §2.2`, the column contract a
 *  `csv_upload` is held to as well. Must deep-equal `api/test/fixtures/p3/index.ts`'s
 *  `CSV_UPLOAD_HEADER` (l1's own citation for the "declared semantics never header text"
 *  rule) — this file does not import that fixture (a `src` file must not depend on `test/`),
 *  so the two are kept in sync by hand and `l1-headers-lie.spec.ts` is what would catch a
 *  drift. */
export const BIOTIME_COLUMNS = [
  'Date',
  'Time',
  'Punch State',
  'Mask',
  'Temperature',
  'Work Code',
  'Work Code Alias',
  'Serial Number',
  'Device Name',
  'Data Sources',
] as const

export type ParsedFile = {
  result: PunchSourceResult
  /** Every LINE the text held — title, window, section headers, column headers, blanks and
   *  punches. PD-130's third count, computed here because the parser is the only thing that
   *  ever saw the file's true line count; `IngestContext.physicalRows` is the channel that
   *  carries it on to `ingest()` (barrel doc, `index.ts:145-155`). */
  physical_rows: number
  /** Non-null when the FILE itself — not one row of it — cannot be trusted at all: a header
   *  that lies about column semantics (L1), or an undeclared column present on every row
   *  (L9). `result.rows` is empty whenever this is set; nothing here is imported. */
  batch_error: string | null
}

export type ParsedSectionHeader = {
  name: string
  badge: string
  position: string
  department: string
  department_id: string
}

const NBSP = ' '

/** `Employee: <name>[<badge>] Position: [<pos>] Department: <dept>[<dept_id>]` — with the
 *  same two tolerances `extract.py:69-71` grants (repeated `Employee:` prefixes, a position
 *  that is not itself bracketed) plus the fix ruling #7 asks for: brackets around the
 *  position are OPTIONAL, not merely tolerated for `[digits]`, so `Position: Position[1]`
 *  (the real corpus's row 140) matches instead of silently keeping the previous employee. */
const EMPLOYEE_HEADER_RE =
  /^(?:Employee:\s*)+(?<name>.*?)\s*Position:\s*\[?(?<position>[^\]]*)\]?\s*Department:\s*(?<dept>.*?)\[(?<deptId>[^\]]+)\]\s*$/

/** The badge lives at the END of the name field, in brackets — `extract.py`'s `ID_RE`, widened
 *  from `\[(\d+)\]\s*$` to `\[([^\]]+)\]\s*$` (ruling #7) so a non-numeric fixture badge
 *  (`l8-nbsp-1`) resolves as well as a real BioTime id (`13`). */
const BADGE_SUFFIX_RE = /\[([^\]]+)\]\s*$/

/** Both window-line shapes: the real export's `From 2026-07-01 00:00:00 To 2026-08-01
 *  23:59:59` (`extract.py:243-244`) and `buildCsvUploadFixture`'s `From 2026-07-01 To
 *  2026-08-01`. */
const WINDOW_LINE_RE =
  /^From\s+(?<from>\d{4}-\d{2}-\d{2})(?:\s+\d{2}:\d{2}:\d{2})?\s+To\s+(?<to>\d{4}-\d{2}-\d{2})(?:\s+\d{2}:\d{2}:\d{2})?\s*$/

/** A source line the parser could build no `PunchRow` from at all — PD-170: this is carried
 *  ONLY as a warning, in NEITHER `row_count` nor `rows_rejected` (that identity is
 *  `ingest()`'s, over the `PunchRow`s this file DID produce). */
const UNPARSEABLE_CODE = 'row_unparseable'
export const NBSP_RECOVERED_CODE = 'nbsp_recovered'
export const BROKEN_DATE_RECOVERED_CODE = 'broken_date_recovered'
export const NAME_IN_CODE_COLUMN_CODE = 'name_in_code_column'

/** Parses one BioTime/CSV export line into `parseSectionHeader`'s three parts, or `null` if
 *  the line is not a section header at all — the same two-step `extract.py` uses: match the
 *  whole header, then pull the badge back out of the trailing `[…]` on the NAME. */
export function parseSectionHeader(line: string): ParsedSectionHeader | null {
  const match = EMPLOYEE_HEADER_RE.exec(line.trim())
  if (!match?.groups) return null
  const rawName = match.groups['name']?.trim() ?? ''
  const badgeMatch = BADGE_SUFFIX_RE.exec(rawName)
  if (!badgeMatch?.[1]) return null
  const badge = badgeMatch[1]
  const name = rawName
    .slice(0, badgeMatch.index)
    .replace(/,\s*$/, '')
    .trim()
  return {
    name,
    badge,
    position: match.groups['position']?.trim() ?? '',
    department: match.groups['dept']?.trim() ?? '',
    department_id: match.groups['deptId']?.trim() ?? '',
  }
}

/** RFC-4180 cell splitting for one line: a delimiter or a quote inside a field forces
 *  quoting, and a doubled `""` inside a quoted field is one literal quote — the reverse of
 *  `p3/index.ts`'s own `csvCell` writer. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        current += char
      }
      continue
    }
    if (char === '"' && current === '') {
      inQuotes = true
      continue
    }
    if (char === ',') {
      cells.push(current)
      current = ''
      continue
    }
    current += char
  }
  cells.push(current)
  return cells
}

function stripNbsp(value: string): { value: string; hadNbsp: boolean } {
  if (!value.includes(NBSP)) return { value, hadNbsp: false }
  return { value: value.replaceAll(NBSP, '').trim(), hadNbsp: true }
}

function warningAr(en: string): string {
  // No phase-3 Arabic copy is registered anywhere yet (`errors.ts` carries no phase-3
  // `DOMAIN_ERROR_CODES` entries) — a placeholder that names the same fact rather than a
  // blank string, which `assertSanity`'s envelope check elsewhere in this wave refuses.
  return `تنبيه أثناء الاستيراد: ${en}`
}

/**
 * Turns BioTime/CSV export TEXT into a `ParsedFile`. Never throws on a per-row defect — a
 * data-quality tolerance (§2.2's four L8 recoveries) becomes a warning and the punch is
 * still produced; a row this parser cannot build a `PunchRow` from at all becomes a warning
 * with no matching row (PD-170); a whole-file structural defect (a lying header, an
 * undeclared column) sets `batch_error` and returns no rows at all.
 */
export function parseBioTimeText(text: string): ParsedFile {
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const physicalRows = lines.length

  if (lines.length === 0) {
    return { result: { rows: [], declared_window: null, warnings: [] }, physical_rows: 0, batch_error: null }
  }

  const warnings: ImportWarning[] = []
  const rows: PunchRow[] = []
  let declaredWindow: PunchSourceWindow | null = null
  let batchError: string | null = null

  let index = 1 // row 1 (index 0) is the title line; nothing here asserts its exact text.
  const secondLine = lines[1]
  if (secondLine !== undefined) {
    const windowMatch = WINDOW_LINE_RE.exec(secondLine.trim())
    if (windowMatch?.groups) {
      declaredWindow = { from: windowMatch.groups['from']!, to: windowMatch.groups['to']! }
      index = 2
    }
  }

  let currentEmployee: ParsedSectionHeader | null = null
  let expectHeaderNext = false

  for (; index < lines.length; index += 1) {
    const physicalLineNo = index + 1
    const rawLine = lines[index] ?? ''

    if (rawLine.trim() === '') {
      currentEmployee = null
      expectHeaderNext = false
      continue
    }

    if (rawLine.startsWith('Employee:')) {
      const parsed = parseSectionHeader(rawLine)
      if (!parsed) {
        batchError = `row ${physicalLineNo}: employee header not in the documented shape: ${JSON.stringify(rawLine)}`
        break
      }
      currentEmployee = parsed
      expectHeaderNext = true
      continue
    }

    if (expectHeaderNext) {
      // THE POSITIONAL CHECK L1 exists for: the line right after an `Employee:` header is
      // ALWAYS the column header, whatever it happens to say — so a lying relabelling (L1
      // swaps the Date/Time LABELS while leaving every data cell in TX_COLS order) is caught
      // here, by POSITION, and never by trusting whatever text sits in the file's own row.
      const headerCells = splitCsvLine(rawLine)
      const declared = headerCells.slice(0, BIOTIME_COLUMNS.length)
      const matches =
        declared.length === BIOTIME_COLUMNS.length &&
        declared.every((cell, i) => cell === BIOTIME_COLUMNS[i])
      if (!matches) {
        batchError =
          `row ${physicalLineNo}: the column header does not match the declared BioTime ` +
          `contract — expected ${JSON.stringify(BIOTIME_COLUMNS)}, got ${JSON.stringify(headerCells)}`
        break
      }
      expectHeaderNext = false
      continue
    }

    if (!currentEmployee) {
      batchError = `row ${physicalLineNo}: a punch before any employee header`
      break
    }

    const cells = splitCsvLine(rawLine)
    if (cells.length > BIOTIME_COLUMNS.length) {
      // L9: a column-shaped defect — on every row, never one cell — so the whole file is
      // refused rather than silently importing the ten declared columns and dropping
      // whatever else was there (that silent drop is itself the guess this case forbids).
      const extra = cells.slice(BIOTIME_COLUMNS.length).join(',')
      batchError =
        `row ${physicalLineNo}: an undeclared column carries '${extra}' — the header ` +
        `declares only ${BIOTIME_COLUMNS.length} columns`
      break
    }
    if (cells.length < BIOTIME_COLUMNS.length) {
      // A line this parser cannot build a PunchRow from at all (PD-170) — an L5-shaped
      // failure at the PARSER layer, not the L8 recoveries below. Named and skipped; never
      // counted in row_count or rows_rejected, both of which are `ingest()`'s to compute
      // over the PunchRows this file actually produced.
      warnings.push({
        code: UNPARSEABLE_CODE,
        message_ar: warningAr(`تعذر إنشاء بصمة من الصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: expected ${BIOTIME_COLUMNS.length} columns, got ${cells.length}`,
        source_row_no: physicalLineNo,
        detail: { cells },
      })
      continue
    }

    const [dateCell, timeCell, punchStateCell, maskCell, temperatureCell, workCodeCell, workCodeAliasCell, serialCell, deviceNameCell, dataSourceCell] = cells as [
      string, string, string, string, string, string, string, string, string, string,
    ]

    const dateStripped = stripNbsp(dateCell)
    const timeStripped = stripNbsp(timeCell)
    if (timeStripped.hadNbsp || dateStripped.hadNbsp) {
      warnings.push({
        code: NBSP_RECOVERED_CODE,
        message_ar: warningAr(`تمت إزالة مسافة غير فاصلة من الصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: a non-breaking space was stripped from a cell before parsing; the punch was recorded`,
        source_row_no: physicalLineNo,
        detail: { corruption: 'nbsp' },
      })
    }

    let isoDate: string
    const isoMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(dateStripped.value.trim())
    const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateStripped.value.trim())
    if (isoMatch?.[1]) {
      isoDate = isoMatch[1]
    } else if (dmyMatch) {
      isoDate = `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`
      warnings.push({
        code: BROKEN_DATE_RECOVERED_CODE,
        message_ar: warningAr(`أعيد بناء تاريخ نصي في الصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: date '${dateStripped.value.trim()}' recovered as ${isoDate}`,
        source_row_no: physicalLineNo,
        detail: { original: dateStripped.value.trim(), recovered: isoDate },
      })
    } else {
      warnings.push({
        code: UNPARSEABLE_CODE,
        message_ar: warningAr(`تعذر تفسير تاريخ الصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: unrecognised date '${dateStripped.value.trim()}'`,
        source_row_no: physicalLineNo,
        detail: { date: dateStripped.value.trim() },
      })
      continue
    }

    const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeStripped.value.trim())
    if (!timeMatch) {
      warnings.push({
        code: UNPARSEABLE_CODE,
        message_ar: warningAr(`تعذر تفسير وقت الصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: unrecognised time '${timeStripped.value.trim()}'`,
        source_row_no: physicalLineNo,
        detail: { time: timeStripped.value.trim() },
      })
      continue
    }
    const [, hh, mm, ss] = timeMatch
    const punchedAtLocal = `${isoDate}T${hh}:${mm}:${ss ?? '00'}`

    const punchStateTrimmed = punchStateCell.trim()
    const punchState =
      punchStateTrimmed === 'Check In' ? 'check_in' : punchStateTrimmed === 'Check Out' ? 'check_out' : null
    if (!punchState) {
      warnings.push({
        code: UNPARSEABLE_CODE,
        message_ar: warningAr(`حالة بصمة غير معروفة في الصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: unrecognised punch state '${punchStateTrimmed}'`,
        source_row_no: physicalLineNo,
        detail: { punch_state: punchStateTrimmed },
      })
      continue
    }

    let workCode: string | null = workCodeCell === '' ? null : workCodeCell
    // L8's hardest tolerance: nothing about the ROW is structurally wrong, only that the
    // block's own employee name shows up verbatim where a code belongs. Recorded, never
    // nulled — an operator needs the polluted value to go and fix the file.
    if (workCode !== null && workCode === currentEmployee.name) {
      warnings.push({
        code: NAME_IN_CODE_COLUMN_CODE,
        message_ar: warningAr(`اسم موظف ظهر في عمود الرمز بالصف ${physicalLineNo}`),
        message_en: `row ${physicalLineNo}: '${workCode}' found in the Work Code column`,
        source_row_no: physicalLineNo,
        detail: { value: workCode },
      })
    }

    rows.push({
      device_serial: serialCell.trim(),
      device_name: deviceNameCell === '' ? null : deviceNameCell,
      raw_badge: currentEmployee.badge,
      punched_at_local: punchedAtLocal,
      punch_state: punchState,
      work_code: workCode,
      work_code_alias: workCodeAliasCell === '' ? null : workCodeAliasCell,
      temperature: temperatureCell === '' ? null : temperatureCell,
      mask: maskCell === '' ? null : maskCell,
      data_source: dataSourceCell === '' ? null : dataSourceCell,
      source_evidence: {
        name: currentEmployee.name,
        position: currentEmployee.position,
        department: currentEmployee.department,
        department_id: currentEmployee.department_id,
      },
      source_row_no: physicalLineNo,
    })
  }

  if (batchError) {
    return { result: { rows: [], declared_window: declaredWindow, warnings: [] }, physical_rows: physicalRows, batch_error: batchError }
  }
  return { result: { rows, declared_window: declaredWindow, warnings }, physical_rows: physicalRows, batch_error: null }
}
