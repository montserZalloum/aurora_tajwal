import { MANUAL_ENTRY_MAX_SECONDS, type SecondsObject } from '@tajwal/contracts'
import type { GridCell, ManualEntryInput, SuggestedFillRow } from '../../../api/attendance'
import { parseHoursDraft, HOURS_RANGE_AR } from '../hours-draft'

/**
 * T-2's pure logic, lifted out of `../T02DailySheet.tsx` so the inline commit's
 * decision tree is testable without a DOM. NOTHING here imports React or calls a
 * hook: these functions decide, the page executes (mutations, focus visits, toasts).
 * Every decision order and every Arabic string is byte-identical to the code that
 * lived in the page — the DOM-level spec (`app/test/pages/t02.spec.tsx`) is the
 * proof nothing moved semantically.
 */

/** PRD-INV-7's refusal — a cell with a record is never blanked from the inline input. */
const INV7_REFUSAL_AR = 'سجل موجود لا يُلغى من هنا — blank ≠ صفر (PRD-INV-7)'

// ── the inline commit's decision ─────────────────────────────────────────────

/** Everything `commitCell` reads from the page's state, as values. */
export type CommitInput = {
  /** The row's cell for the day (`entry.row.cells[day - 1]`) — missing or locked commits nothing. */
  cell: GridCell | undefined
  /** The input's text, ALREADY TRIMMED by the caller. */
  text: string
  /** Enter is the tablet's deliberate «حفظ والتالي» and ALWAYS evaluates; a blur needs `visitTouched`. */
  viaEnter: boolean
  /** The focusVisit dirty check's result, computed by the page (which owns the ref's read/clear):
   *  `visit?.contractId === contractId && visit.touched`. */
  visitTouched: boolean
  /** The contract's suggestion row, when §2.10's pre-load answered one. */
  suggestion: SuggestedFillRow | undefined
  contractId: string
}

/**
 * What one inline commit should do — decided here, executed by the page:
 * `noop` writes nothing; `refuse` flashes the message; `open-editor` routes a
 * record's change through the modal (an adjustment carries a reason by CHECK,
 * record.ts:409-412); `write` is `POST /attendance/manual` (grid.ts:198-205).
 */
export type CommitDecision =
  | { kind: 'noop' }
  | { kind: 'refuse'; message: string }
  | { kind: 'open-editor'; text: string }
  | { kind: 'write'; body: ManualEntryInput; accepted: boolean }

export function decideCommit(input: CommitInput): CommitDecision {
  const { cell, text, viaEnter, visitTouched, suggestion: s, contractId } = input
  if (!cell || cell.locked) return { kind: 'noop' }
  // A blur on an untouched field — no request (PD-288's dirty check, no parsing).
  if (!viaEnter && !visitTouched) return { kind: 'noop' }
  if (cell.record_id !== null) {
    if (text === (cell.hours ?? '')) return { kind: 'noop' } // unchanged from the cell's own text: nothing to write
    if (text === '') return { kind: 'refuse', message: INV7_REFUSAL_AR }
    return { kind: 'open-editor', text }
  }
  if (text === '') return { kind: 'noop' } // blank on blank — INV-7's no-op
  const accepted = !!s && s.suggested_hours !== null && s.suggested_hours === text
  let seconds: SecondsObject
  if (accepted && s.suggested_seconds) {
    seconds = s.suggested_seconds
  } else {
    const parsed = parseHoursDraft(text)
    if (!parsed.ok) return { kind: 'refuse', message: parsed.error }
    seconds = parsed.seconds
  }
  // The accepted-suggestion path bypasses the parser, so the range check stays shared.
  if (seconds.seconds < 0 || seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
    return { kind: 'refuse', message: HOURS_RANGE_AR }
  }
  return {
    kind: 'write',
    accepted,
    body: {
      contract_id: contractId,
      entry_date: cell.date,
      seconds,
      accepted_suggestion: accepted,
      suggested_seconds: s?.suggested_seconds ?? null,
      reason_code_id: null,
      note: null,
    },
  }
}

// ── the day-key reset effect's rule ──────────────────────────────────────────

/**
 * Is the move `prevKey → nextKey` a change of day (keys are `${department}|${date}`)?
 * The FIRST department arriving (the catalogue landing after mount, `'' → id`) on the
 * same day is NOT a change: a sign confirmed while the catalogue was still loading
 * stays queued. Anything else discards the day's local facts.
 */
export function isDayChange(prevKey: string | null, nextKey: string): boolean {
  if (prevKey === null) return false // mount — everything is already at its initial value
  const [prevDept, prevDate] = prevKey.split('|')
  const nextDate = nextKey.split('|')[1]
  if (prevDept === '' && prevDate === nextDate) return false // '' → id on the same day
  return prevKey !== nextKey
}

// ── the suggestion prefill loop ──────────────────────────────────────────────

/**
 * §2.10's prefill: blank cells only (INV-7 — a cell with a record shows the record),
 * a null suggestion IS an answer and fills nothing (grid.ts:633-635), and a
 * supervisor's edit outranks a re-fill. Exactly the page effect's loop — including
 * returning a fresh `{ ...prev }` copy every call, changed or not.
 */
export function prefillDrafts(
  prev: Record<string, string>,
  suggestions: Map<string, SuggestedFillRow>,
  cellOf: (contractId: string) => GridCell | undefined,
): Record<string, string> {
  const next = { ...prev }
  for (const [contractId, s] of suggestions) {
    if (contractId in next) continue // a supervisor's edit outranks a re-fill
    const cell = cellOf(contractId)
    if (!cell || cell.record_id !== null || cell.locked || s.suggested_hours === null) continue
    next[contractId] = s.suggested_hours
  }
  return next
}
