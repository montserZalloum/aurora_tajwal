import type { FiloParser } from '../index.js'
import { owedBy } from '../not-implemented.js'

/**
 * The BIFF `.xls` reader for FILO's `First In Last Out` sheet (§2.3) — DEFERRED to P3-T23.
 *
 * `FiloParser.parse()` has NO test anywhere that feeds it bytes:
 * `filo-verification-unit.spec.ts:255-271` asserts only that `createFiloParser()` returns an
 * object with a `.parse` function, and its own header explains why — R-38 / PD-162 reserve
 * the raw workbook for the audited Python unit alone (`filo_20260815.py`), and feeding this
 * file fabricated BIFF bytes would flip this test from today's `owedBy` red to a real parse
 * failure the day P3-T06 lands, which is the "asserts today's absence AND tomorrow's
 * presence" trap this lane's brief warns against.
 *
 * No pure-JS BIFF reader is installed in this workspace, and the candidates are a registry
 * version carrying two known advisories, a non-registry CDN tarball, or a third-party
 * republish (CONVENTIONS §2 puts spreadsheet libraries in phase 8 in any case). Buying any of
 * those for a surface no test exercises is the wrong trade, so `parse()` THROWS a named
 * not-implemented naming P3-T23 — the same discipline `owedBy()` follows everywhere else in
 * this module, and for the same reason: a factory that returned a plausible empty
 * `PunchSourceResult` would be worse than one that refuses, because a controller could then
 * answer `200 []` for a reader nobody has written.
 *
 * WHAT FOLLOWS IS THE SHEET'S REAL CONTRACT, written down so P3-T23 is a reader plugged into
 * an already-agreed shape and not a fresh design. The audited reference is
 * `verification-scripts/08-filo/filo_20260815.py:68-71,147-163`; `spec.md §2.3` names the
 * same facts from the product side.
 *
 * - Sheet name: exactly `'First In Last Out'` — no other sheet, and the workbook is refused
 *   if the sheet list is not exactly `[FILO_SHEET_NAME]`.
 * - Ten columns, in order (`FILO_HEADER` below) — the header row is checked word for word;
 *   any other header is refused, never silently remapped.
 * - Every cell is read AS TEXT and trimmed. The device writes date and time as text, not as
 *   an Excel serial — a reader that coerces to a number/Date is already wrong. With SheetJS
 *   that means `raw: false` (reading `.w`, never `.v`); xlrd's own default is text already.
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
 * - `warnings`: an `ImportWarning[]` for anything RECOVERED rather than rejected (a stray
 *   diacritic, an NBSP, a malformed clock the reader could still read) — never a reason to
 *   drop a punch.
 * - `device_serial`: the sheet carries no serial in any of its ten columns.
 *   `import_batch_filo_names_a_device` (0300) requires the BATCH's device to supply one; how
 *   a zero-argument `parse(buffer)` learns it is an open question for P3-T23, not settled
 *   here (`createFiloParser()` takes no arguments today, and no spec discriminates between
 *   the candidate resolutions because no spec feeds `parse()` bytes).
 *
 * Do not add a dependency for this stub — it throws before any BIFF bytes are ever read.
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

export function createFiloXlsParser(): FiloParser {
  return {
    parse(_buffer) {
      return owedBy('FiloXlsParser.parse', 'P3-T23')
    },
  }
}
