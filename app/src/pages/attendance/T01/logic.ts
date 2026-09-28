import { Hours, type SecondsObject } from '@tajwal/contracts'
import type {
  AdjustRecordInput,
  AdjustmentWriteKind,
  GridCell,
  GridContractRow,
  GridPersonGroup,
  GridTotals,
  ManualEntryInput,
  SuggestedFillRow,
} from '../../../api/attendance'
import type { ClassificationSummaryRow } from '../../../api/classification'
import { dayOfWeekAr } from '../../../lib/format'
import { parseHoursDraft } from '../hours-draft'

/**
 * T-1's pure logic, lifted out of `../T01MonthlyGrid.tsx` so it is testable without
 * a DOM. NOTHING here imports React or calls a hook: these functions decide, the
 * page executes (mutations, focus, toasts). Every decision order and every Arabic
 * string is byte-identical to the code that lived in the page — the DOM-level specs
 * (`app/test/pages/t01*.spec.tsx`) are the proof nothing moved semantically.
 */

/** A contract row with its person group — the axis Enter/Ctrl+D walks. */
export type RowEntry = { group: GridPersonGroup; row: GridContractRow }

// ── grid-cell identity ─────────────────────────────────────────────────────

/** The day cells' map/DOM key: one per (contract, day). */
export function cellKey(contractId: string, day: number): string {
  return `${contractId}:${day}`
}

/**
 * `moveFocus`'s clamping, pure: the row index clamps to the flat row list, the day
 * clamps to 1..daysInMonth. Returns the target's key AND its contract id (the page
 * needs the id to scroll an unrendered row into the virtualizer's window); `null`
 * when the contract is not on screen.
 */
export function nextCellKey(
  rows: RowEntry[],
  daysInMonth: number,
  contractId: string,
  day: number,
  dir: 'down' | 'up' | 'left' | 'right',
): { key: string; contractId: string } | null {
  const idx = rows.findIndex((e) => e.row.employment_contract_id === contractId)
  if (idx === -1) return null
  let nextIdx = idx, nextDay = day
  if (dir === 'down') nextIdx = Math.min(idx + 1, rows.length - 1)
  else if (dir === 'up') nextIdx = Math.max(idx - 1, 0)
  else if (dir === 'right') nextDay = Math.min(day + 1, daysInMonth)
  else if (dir === 'left') nextDay = Math.max(day - 1, 1)
  const next = rows[nextIdx]
  if (!next) return null
  return { key: cellKey(next.row.employment_contract_id, nextDay), contractId: next.row.employment_contract_id }
}

// ── totals / rendering helpers ─────────────────────────────────────────────

/**
 * A contract row's classification columns come from the summary row the server
 * returned for that contract ID — never re-derived from the rendered grid rows.
 * Without a summary row the grid payload's own (nullable) values stand.
 */
export function withClassification(totals: GridTotals, summaryRow: ClassificationSummaryRow | undefined): GridTotals {
  if (!summaryRow) return totals
  return {
    ...totals,
    basic: summaryRow.basic.hours,
    ot_authorised: summaryRow.overtime_authorised.hours,
    ot_unauthorised: summaryRow.overtime_unauthorised.hours,
    rest: summaryRow.rest_day.hours,
    holiday: summaryRow.holiday.hours,
  }
}

/**
 * INV-7's grey zero, answered by the contracts' `Hours` — never by parsing the string
 * here. A malformed `hours` string must not throw at RENDER and blank the whole grid
 * (there is no ErrorBoundary in app/src): one odd cell stays one odd, non-grey cell.
 */
export function isZeroHours(hours: string): boolean {
  try {
    return Hours.fromDecimalHours(hours).isZero()
  } catch {
    return false
  }
}

// ── the F2 editor's commit decision ────────────────────────────────────────

/** Everything `commitEditor` reads from the page's state, as values. */
export type EditorWriteInput = {
  mode: 'hours' | 'fromto'
  editor: {
    recordId: string | null
    /** §2.15's optimistic concurrency — sent back as `expected_version`. NEVER defaulted: a null here refuses the commit. */
    version: number | null
    /** The cell's own hours string at open — the dirty check compares against it, no parsing. */
    hours: string | null
    contractId: string
    /** `GridCell.date` — the manual entry's `entry_date`, taken from the cell, never re-derived. */
    date: string
  }
  draftHours: string
  draftIn: string
  draftOut: string
  draftKind: AdjustmentWriteKind
  /** The reason the commit carries: the picker's selection, pre-selected to the first row. */
  reasonCodeId: string
  /** Already trimmed; `null` when blank. */
  note: string | null
}

/**
 * What one commit should do — decided here, executed by the page:
 * `noop` closes the editor without a write; `error` keeps it open with the message;
 * `adjust` is `PUT /attendance/{id}` on an existing record; `manual` is
 * `POST /attendance/manual` on a blank cell (grid.ts:198-205).
 */
export type EditorWritePlan =
  | { kind: 'noop' }
  | { kind: 'error'; message: string }
  | { kind: 'adjust'; id: string; body: AdjustRecordInput }
  | { kind: 'manual'; body: ManualEntryInput }

export function planEditorWrite(input: EditorWriteInput): EditorWritePlan {
  const ed = input.editor
  const note = input.note

  if (input.mode === 'hours') {
    const text = input.draftHours.trim()
    if (text === (ed.hours ?? '')) {
      // Unchanged — a string compare against the cell's own text, no parsing: no write.
      // (Subsumes INV-7's blank-on-blank no-op: blank ≠ 0, there is nothing to write.)
      return { kind: 'noop' }
    }
    if (ed.recordId !== null && text === '') {
      return { kind: 'error', message: 'سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)' }
    }
    const parsed = parseHoursDraft(text)
    if (!parsed.ok) return { kind: 'error', message: parsed.error }
    const seconds = parsed.seconds
    if (ed.recordId !== null) {
      if (ed.version === null) return { kind: 'error', message: 'نسخة السجل غير معروفة — أعد تحميل الشبكة' }
      if (!input.reasonCodeId) return { kind: 'error', message: 'اختر رمز السبب' }
      return {
        kind: 'adjust',
        id: ed.recordId,
        body: {
          kind: input.draftKind,
          to_seconds: seconds,
          reason_code_id: input.reasonCodeId,
          note,
          override_id: null,
          expected_version: ed.version,
        },
      }
    }
    return {
      kind: 'manual',
      body: {
        contract_id: ed.contractId,
        entry_date: ed.date,
        seconds,
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: input.reasonCodeId || null,
        note,
      },
    }
  }

  // from–to mode (PD-12): both clock times or neither, and never equal.
  if (!input.draftIn || !input.draftOut) {
    return { kind: 'error', message: 'أدخل وقتي الدخول والخروج معاً — لا نصف قياس (PD-12)' }
  }
  if (input.draftIn === input.draftOut) {
    return { kind: 'error', message: 'وقت الخروج يجب أن يختلف عن وقت الدخول' }
  }
  if (ed.recordId !== null) {
    if (ed.version === null) return { kind: 'error', message: 'نسخة السجل غير معروفة — أعد تحميل الشبكة' }
    if (!input.reasonCodeId) return { kind: 'error', message: 'اختر رمز السبب' }
    return {
      kind: 'adjust',
      id: ed.recordId,
      body: {
        kind: input.draftKind,
        in_at: input.draftIn,
        out_at: input.draftOut,
        reason_code_id: input.reasonCodeId,
        note,
        override_id: null,
        expected_version: ed.version,
      },
    }
  }
  return {
    kind: 'manual',
    body: {
      contract_id: ed.contractId,
      entry_date: ed.date,
      in_at: input.draftIn,
      out_at: input.draftOut,
      accepted_suggestion: false,
      suggested_seconds: null,
      reason_code_id: input.reasonCodeId || null,
      note,
    },
  }
}

// ── Ctrl+D's suggested fill-down ───────────────────────────────────────────

/**
 * §6.4.1 "fills down the suggested value": the walk over the contract rows from the
 * focused row downward, pure. A row is SKIPPED (never written) when its cell is
 * missing or already holds a record, when the cell or the day column is locked
 * (DS-59's TWO locks), when the server omitted the contract, or when its answer is
 * `suggested_seconds === null` (a rest day IS an answer). Rows before `startIdx`
 * are not visited. The page writes the returned `fills` sequentially, carrying what
 * the client was SHOWN (PD-140).
 */
export function planSuggestedFill(
  rows: RowEntry[],
  startIdx: number,
  day: number,
  suggestionsByContract: ReadonlyMap<string, SuggestedFillRow>,
  lockedDaySet: ReadonlySet<number>,
): { fills: Array<{ contractId: string; date: string; seconds: SecondsObject }>; skipped: number } {
  const fills: Array<{ contractId: string; date: string; seconds: SecondsObject }> = []
  let skipped = 0
  for (const e of rows.slice(startIdx)) {
    const c = e.row.cells[day - 1]
    const s = suggestionsByContract.get(e.row.employment_contract_id)
    if (!c || c.record_id !== null || c.locked || lockedDaySet.has(day) || !s || s.suggested_seconds === null) {
      skipped += 1
      continue
    }
    fills.push({ contractId: e.row.employment_contract_id, date: c.date, seconds: s.suggested_seconds })
  }
  return { fills, skipped }
}

/**
 * The fill's one toast. «تخطّي M» counts, over the rows actually walked, every row
 * the loop did not write; a REFUSED write is none of those — it is counted
 * («مرفوض R») with the first refusal's `messageAr`, and is never reported as
 * «لا يوجد اقتراح».
 */
export function fillToast(filled: number, skipped: number, refused: number, firstRefusal: string | null): string {
  if (refused > 0) {
    return `عُبِّئت ${filled} خلية · تخطّي ${skipped} · مرفوض ${refused} — ${firstRefusal}`
  }
  if (filled > 0) {
    return `عُبِّئت ${filled} خلية · تخطّي ${skipped}`
  }
  return 'لا يوجد اقتراح قابل للتعبئة في هذا العمود من الصف الحالي فما دون'
}

// ── paste from Excel ───────────────────────────────────────────────────────

/** The clipboard block → rows of tab-separated cells (position-anchored, §2.12). */
export function parsePasteBlock(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // Excel copies carry a trailing newline per row — strip ALL trailing empty lines,
  // never just one, or "8\n\n" would send a phantom [""] row. Keeping the last line
  // when everything is empty leaves exactly one cell, so `block` is never empty.
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((line) => line.split('\t'))
}

// ── cell tooltip ───────────────────────────────────────────────────────────

/** The day cell's `title` — pure in its arguments (the name, the cell, the lock). */
export function cellTooltip(name: string, cell: GridCell, locked: boolean): string {
  const parts = [`${name} — يوم ${cell.day} (${dayOfWeekAr(cell.date)})`, cell.kind]
  parts.push(cell.hours === null ? 'بلا سجل (blank)' : `${cell.hours} ساعة`)
  if (cell.source !== null) parts.push(`المصدر: ${cell.source}`)
  if (cell.corrected) parts.push('مُعدَّل — سُجّل تصحيح على هذا الدوام')
  if (cell.adjusted) parts.push('تعديل/تجاوز يدوي مطبَّق')
  if (cell.crosses_midnight) {
    // BR-5a: the split is phase 4's (`GridCell.midnight_split`) — never halved locally.
    let note = 'وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة في يوم الدخول (BR-5)'
    note += cell.midnight_split
      ? ` — ${cell.midnight_split.holiday_hours} س عطلة + ${cell.midnight_split.basic_hours} س أساسي (BR-5a)`
      : ' — التفصيل الكامل في التتبّع (BR-5a)'
    parts.push(note)
  }
  if (cell.suggested_hours !== null) parts.push(`المقترح: ${cell.suggested_hours} ساعة`)
  if (cell.out_of_roster) parts.push(cell.out_of_roster_accepted_at === null ? 'خارج الروستر — بانتظار القبول (FR-ATT-6)' : 'خارج الروستر — مقبول')
  if (locked) parts.push('مقفل (DS-59)')
  // P4-FIX-08: the MONTHLY `ClassificationSummaryRow` values were removed from the cell
  // tooltip. The tooltip keeps the crossing and ordinary attendance facts; the day's own
  // buckets live in the day-detail panel (GET /classification/day), and the summary is
  // kept solely for the department/contract totals (INV-9).
  if (cell.note) parts.push(cell.note)
  return parts.join(' · ')
}
