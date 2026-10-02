import { Hours, type SegmentInput } from '@tajwal/contracts'
import type {
  GridCell,
  GridContractRow,
  GridPersonGroup,
  GridTotals,
  ManualEntryInput,
  PostAdjustmentInput,
  PutRecordSegmentsInput,
  SuggestedFillRow,
} from '../../../api/attendance'
import type { ClassificationSummaryRow } from '../../../api/classification'
import { toBusinessDateTimeLocal } from '../../../lib/business-date'
import { dayOfWeekAr } from '../../../lib/format'
import { SEGMENT_ORIGIN_AR } from '../../../lib/segment-origin'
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

// ── the F2 SEGMENT editor ───────────────────────────────────────────────────

/**
 * ONE ROW OF THE F2 EDITOR — a supervisor's IN/OUT pair plus the two day-span flags.
 *
 * `in_at`/`out_at` ARE `HH:mm` CLOCKS, not the ISO instants `AttendanceSegment` carries
 * on the read (segment.ts's own header says why: the read composes in Amman server-side
 * so a client never owns a second timezone implementation). The conversion both ways
 * therefore lives here, once, instead of in every handler.
 *
 * `ends_next_day` AND `starts_next_day` ARE SEPARATE FLAGS AND NOT REDUNDANT, which is the
 * one thing about the segment model a screen gets wrong first: `ends_next_day` is 24 h BY
 * DEFINITION (equal clocks plus the flag — R1), and an ordinary overnight shift spells
 * itself with an `out_at` that READS EARLIER. `starts_next_day` is the OTHER night segment
 * — the `03:00⁺¹ → 06:00` half of a `22:00 → 02:00` shift, which without the flag would be
 * measured against the same origin as its first half and collide with it.
 */
export type SegmentDraft = {
  /** Stable across edits so React does not remount the row's inputs on every keystroke. */
  key: string
  in_at: string
  out_at: string
  ends_next_day: boolean
  starts_next_day: boolean
}

/** A blank row, for a day that has no segment yet. */
export function emptySegmentDraft(key: string): SegmentDraft {
  return { key, in_at: '', out_at: '', ends_next_day: false, starts_next_day: false }
}

/**
 * WHY A SEGMENT IS ON THE DAY, in the words a supervisor uses — now the SHARED vocabulary,
 * `lib/segment-origin.ts`, which every screen showing a segment imports (T-4, T-6, T-8 and
 * the two portals). This module used to spell the four origins out here, which made the
 * words a second thing to keep in step with the enum: `roster_suggestion_accepted` is
 * SPELLED OUT rather than shortened because D2 is the whole point of it — a suggestion a
 * supervisor accepted is «مقترح», never a device punch, and «مقترح» alone reads as «a
 * machine's idea» on a row a person typed. Re-exported under the same name so the page and
 * its spec keep importing it from where they always have.
 */
export { SEGMENT_ORIGIN_AR, segmentOriginLabel } from '../../../lib/segment-origin'

/**
 * WHY THERE IS NO SUGGESTION, in words. `SuggestResponse`'s `reason` is a closed list
 * (`SUGGESTED_SEGMENT_NULL_REASONS`) and a screen must never render the key: «windows_disagree»
 * is an operation, not an explanation, and the operator's next question is «then what».
 */
export const SUGGEST_NULL_REASON_AR = {
  rest_day: 'يوم راحة في الجدول',
  public_holiday: 'عطلة رسمية',
  not_rostered: 'لا يوجد جدول يسند هذا اليوم',
  not_employed: 'العقد غير ساري في هذا اليوم',
  work_day_no_shift_type: 'يوم عمل بلا وردية محددة',
  double_shift_transition_day: 'يوم انتقال بين ورديتين',
  split_transition_day: 'يوم انتقال في وردية مقسّمة',
  windows_disagree: 'العقود المختلفة تعطي أوقاتاً مختلفة لهذا اليوم',
  window_length_mismatch: 'الوقت المقترح لا يطابق ساعات الجدول',
  no_window_resolved: 'لم يُحدَّد وقت عمل لهذا اليوم',
} as const

/**
 * The SUGGESTED segments as wire inputs: the ISO instants the suggest response carries
 * become `HH:mm` clocks plus the same two flags `segmentDraftsFromCell` recovers, because
 * the write path is the segment arm and a fill may not go out as instants.
 *
 * A suggestion with NO segments is not converted here — the caller skips the cell and
 * shows `reason`, because «there is no suggestion» and «the roster has an opinion but
 * cannot name two clocks» are different statements and the second one is a work day.
 */
export function suggestedSegmentInputs(
  suggested: readonly { in_at: string; out_at: string; crosses_midnight: boolean }[],
  entryDate: string,
): SegmentInput[] {
  return suggested.map((segment) => {
    const inLocal = toBusinessDateTimeLocal(new Date(segment.in_at))
    const outLocal = toBusinessDateTimeLocal(new Date(segment.out_at))
    const equalClocks = inLocal.slice(11) === outLocal.slice(11)
    const startsNextDay = !segment.crosses_midnight && outLocal.slice(0, 10) !== entryDate
    return {
      in_at: inLocal.slice(11),
      out_at: outLocal.slice(11),
      ...(segment.crosses_midnight && equalClocks ? { ends_next_day: true } : {}),
      ...(startsNextDay ? { starts_next_day: true } : {}),
    }
  })
}

/**
 * PREFILL FROM THE CELL'S EFFECTIVE SEGMENTS (§14). `[]` on a blank day and on a legacy
 * totals-only day alike — `record_id` and `hours` already say which is which, and this
 * function refuses to guess (see the page, which opens one blank row instead).
 *
 * The two flags are RECOVERED, not stored: a segment whose Amman clock is equal on both
 * ends with `crosses_midnight` is the 24 h spelling, and a segment whose Amman DATE is the
 * entry date's successor is the second half of a night shift. Anything else crossing
 * midnight is an ordinary overnight pair whose `out_at` reads earlier, and needs no flag.
 */
export function segmentDraftsFromCell(cell: GridCell): SegmentDraft[] {
  return cell.segments.map((segment, index) => {
    const inLocal = toBusinessDateTimeLocal(new Date(segment.in_at))
    const outLocal = toBusinessDateTimeLocal(new Date(segment.out_at))
    const equalClocks = inLocal.slice(11) === outLocal.slice(11)
    // The OUT lands on the entry date only when the segment did not cross midnight; when it
    // did, the OUT's own Amman date is the successor and the IN's is the entry day.
    const startsNextDay = !segment.crosses_midnight && outLocal.slice(0, 10) !== cell.date
    return {
      key: `s${index}-${segment.pair_id}`,
      in_at: inLocal.slice(11),
      out_at: outLocal.slice(11),
      ends_next_day: segment.crosses_midnight && equalClocks,
      starts_next_day: startsNextDay,
    }
  })
}

/** The wire form of one row — the two flags ride only when TRUE, so the body stays readable. */
function segmentInputFromDraft(draft: SegmentDraft): SegmentInput {
  return {
    in_at: draft.in_at,
    out_at: draft.out_at,
    ...(draft.ends_next_day ? { ends_next_day: true } : {}),
    ...(draft.starts_next_day ? { starts_next_day: true } : {}),
  }
}

/** A row's half-open `[)` span in minutes, mirroring the contract's own `segmentDaySpan`. */
function draftSpanMinutes(draft: SegmentDraft): [number, number] | null {
  if (!draft.in_at || !draft.out_at) return null
  const [inH, inM] = draft.in_at.split(':').map(Number) as [number, number]
  const [outH, outM] = draft.out_at.split(':').map(Number) as [number, number]
  if ([inH, inM, outH, outM].some((n) => Number.isNaN(n))) return null
  const start = inH * 60 + inM
  const rawEnd = outH * 60 + outM
  const end = draft.ends_next_day ? start + 24 * 60 : rawEnd <= start ? rawEnd + 24 * 60 : rawEnd
  const shift = draft.starts_next_day ? 24 * 60 : 0
  return [start + shift, end + shift]
}

/** Two drafts whose SPANS match, whatever their row order. `key` is React's, never the wire's. */
function sameSegmentList(drafts: readonly SegmentDraft[], original: readonly SegmentDraft[]): boolean {
  if (drafts.length !== original.length) return false
  const spans = (list: readonly SegmentDraft[]) =>
    list.map(draftSpanMinutes).filter((span): span is [number, number] => span !== null).sort((a, b) => a[0] - b[0])
  return JSON.stringify(spans(drafts)) === JSON.stringify(spans(original))
}

/** The refusals, as ONE function, so the DOM and the specs cannot disagree on the wording. */
export function validateSegmentDrafts(drafts: readonly SegmentDraft[]): string | null {
  if (drafts.length === 0) return 'أضف فترة واحدة على الأقل — اليوم لا يُسجَّل بلا فترات'
  for (const draft of drafts) {
    if (!draft.in_at || !draft.out_at) {
      return 'أدخل وقت الدخول والخروج معاً لكل فترة — لا نصف قياس'
    }
    if (draft.in_at === draft.out_at && !draft.ends_next_day) {
      return 'وقت الخروج يجب أن يختلف عن وقت الدخول — أو تعليم «ينتهي في اليوم التالي» لوردية 24 ساعة'
    }
    if (draft.ends_next_day && draft.in_at !== draft.out_at) {
      return '«ينتهي في اليوم التالي» تعني وردية 24 ساعة كاملة — يجب أن يتساوى وقتا الدخول والخروج'
    }
  }
  // Touching (`14:00` out, `14:00` in) is LEGAL — the half-open `[)` rule of §15.1 makes those
  // two neighbours — so the test is a strict overlap, exactly the contract's own refinement.
  const spans = drafts
    .map(draftSpanMinutes)
    .filter((span): span is [number, number] => span !== null)
    .sort((a, b) => a[0] - b[0])
  for (let i = 1; i < spans.length; i += 1) {
    if (spans[i]![0] < spans[i - 1]![1]) return 'فترتان من اليوم هذا متداخلتان — راجع أوقات الدخول والخروج'
  }
  return null
}

/**
 * R8's TWO KINDS, in the words a supervisor uses. The closed list is `postAdjustmentSchema`
 * (`record.ts`) and the server CHECKS which one the numbers allow, so the label says what the
 * supervisor is asking for rather than naming the row: a raise is «إضافة ساعات» and a cut is
 * «خصم ساعات بموافقة» — «discretion» is a word about authority, not about the day.
 *
 * `correction` and `grace` are NOT here and cannot be: R8 retired `correction` for new rows
 * (a correction of what happened is a segment change) and `grace` is a 0-delta row the
 * payable layer writes, never a person's click.
 */
export const HOUR_ADJUSTMENT_KIND_AR = {
  discretion: 'إضافة ساعات',
  approved_reduction: 'خصم ساعات بموافقة',
} as const

/** The reason the commit carries: the picker's selection, pre-selected to the first row. */
export function hourAdjustmentKinds(): ReadonlyArray<'discretion' | 'approved_reduction'> {
  return ['discretion', 'approved_reduction']
}

/** The F2 editor's commit decision — everything the page reads from its own state. */
export type SegmentWriteInput = {
  editor: {
    recordId: string | null
    /** §2.15's optimistic concurrency — sent back as `expected_version`. NEVER defaulted: a null here refuses the commit. */
    version: number | null
    contractId: string
    /** `GridCell.date` — the entry date, taken from the cell, never re-derived. */
    date: string
    /** The cell's own hours string at open — the hour-override dirty check compares against it. */
    hours: string | null
  }
  drafts: readonly SegmentDraft[]
  /** The prefill this editor opened with — the «nothing changed» comparison, no parsing. */
  original: readonly SegmentDraft[]
  /** The hour override's typed text; `''` means «not touched». */
  hourOverride: string
  /** R8's intent label for an hour change. THE SERVER CHECKS IT against the numbers. */
  adjustmentKind: 'discretion' | 'approved_reduction'
  reasonCodeId: string
  note: string | null
  /** True when the supervisor accepted the roster's suggestion unchanged (§2.10). */
  acceptedSuggestion?: boolean
}

/**
 * What one commit should do — decided here, executed by the page.
 *
 * `noop` closes the editor without a write; `error` keeps it open with the message;
 * `create` is `POST /attendance/manual` with `segments` on a day that has no record;
 * `replace` is `PUT /attendance/{id}/segments` and IS a time change, on a day that has one;
 * `hours` is `POST /attendance/{id}/adjustments`, R8's endpoint, and is NOT a time change.
 *
 * AN HOUR CHANGE WINS OVER A TIME CHANGE, and that order is the decision, not an accident:
 * a supervisor who typed «8» in the hour field meant «pay this day eight hours», and a
 * segments array sitting above it unmodified is the day as it already stands. Sending both
 * in one commit is the three-statements problem `manualEntrySchema`'s refinement exists to
 * refuse, so exactly one of the two is ever sent.
 */
export type SegmentWritePlan =
  | { kind: 'noop' }
  | { kind: 'error'; message: string }
  | { kind: 'create'; body: ManualEntryInput }
  | { kind: 'replace'; id: string; body: PutRecordSegmentsInput }
  | { kind: 'hours'; id: string; body: PostAdjustmentInput }

export function planSegmentWrite(input: SegmentWriteInput): SegmentWritePlan {
  const ed = input.editor
  const note = input.note
  const override = input.hourOverride.trim()

  // The hour override is R8's separate act, and it is only available on a day that has a
  // record: `POST /{id}/adjustments` is by id, and there is no id on a day with no record.
  if (override !== '' && override !== (ed.hours ?? '')) {
    if (ed.recordId === null) {
      return { kind: 'error', message: 'سجّل فترات اليوم أولاً — تعديل الساعات يحتاج سجلاً قائماً' }
    }
    if (ed.version === null) return { kind: 'error', message: 'نسخة السجل غير معروفة — أعد تحميل الشبكة' }
    const parsed = parseHoursDraft(override)
    if (!parsed.ok) return { kind: 'error', message: parsed.error }
    if (!input.reasonCodeId) return { kind: 'error', message: 'اختر سبب تعديل الساعات' }
    return {
      kind: 'hours',
      id: ed.recordId,
      body: {
        kind: input.adjustmentKind,
        to_seconds: parsed.seconds,
        reason_code_id: input.reasonCodeId,
        note,
        override_id: null,
        expected_version: ed.version,
      },
    }
  }

  if (sameSegmentList(input.drafts, input.original)) return { kind: 'noop' }

  const refusal = validateSegmentDrafts(input.drafts)
  if (refusal !== null) return { kind: 'error', message: refusal }

  if (ed.recordId !== null) {
    if (ed.version === null) return { kind: 'error', message: 'نسخة السجل غير معروفة — أعد تحميل الشبكة' }
    if (!input.reasonCodeId) return { kind: 'error', message: 'اختر سبب تعديل الفترات' }
    return {
      kind: 'replace',
      id: ed.recordId,
      body: {
        segments: input.drafts.map(segmentInputFromDraft),
        reason_code_id: input.reasonCodeId,
        note,
        expected_version: ed.version,
      },
    }
  }

  // A NEW DAY NEEDS A REASON, and it is refused here rather than at the server.
  // `manualEntrySchema` requires one unless the supervisor accepted the roster's suggestion
  // unchanged — the one act a reason is not asked for — so this branch is the same
  // exception, applied before the request is built instead of after it is refused.
  if (input.reasonCodeId === '' && input.acceptedSuggestion !== true) {
    return { kind: 'error', message: 'اختر سبب إدخال الدوام' }
  }
  return {
    kind: 'create',
    body: {
      contract_id: ed.contractId,
      entry_date: ed.date,
      segments: input.drafts.map(segmentInputFromDraft),
      accepted_suggestion: input.acceptedSuggestion === true,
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
 * (DS-59's TWO locks), when the server omitted the contract, when the day is
 * `contract_exempt` (there is nothing to fill — §14), or when its answer carries no
 * segments (a rest day IS an answer, and its `reason` is what the page shows). Rows
 * before `startIdx` are not visited. The page writes the returned `fills` sequentially,
 * carrying what the client was SHOWN (PD-140).
 *
 * THE FILL WRITES SEGMENTS, NOT SECONDS. PD-673 R1 replaced the suggested HOURS with the
 * suggested SEGMENTS (`SuggestResponse.segments`, and `null` with a `reason` for a day
 * that has none) because a fill that wrote seconds would record a day whose times nobody
 * ever saw — and the day after a fill has to render the same rows the suggestion named.
 */
export function planSuggestedFill(
  rows: RowEntry[],
  startIdx: number,
  day: number,
  suggestionsByContract: ReadonlyMap<string, SuggestedFillRow>,
  lockedDaySet: ReadonlySet<number>,
): { fills: Array<{ contractId: string; date: string; segments: SegmentInput[] }>; skipped: number } {
  const fills: Array<{ contractId: string; date: string; segments: SegmentInput[] }> = []
  let skipped = 0
  for (const e of rows.slice(startIdx)) {
    const c = e.row.cells[day - 1]
    const s = suggestionsByContract.get(e.row.employment_contract_id)
    if (
      !c ||
      c.record_id !== null ||
      c.locked ||
      lockedDaySet.has(day) ||
      c.contract_exempt ||
      !s ||
      s.segments === null
    ) {
      skipped += 1
      continue
    }
    fills.push({
      contractId: e.row.employment_contract_id,
      date: c.date,
      segments: suggestedSegmentInputs(s.segments, c.date),
    })
  }
  return { fills, skipped }
}

/**
 * The fill's one toast. «تخطّي M» counts, over the rows actually walked, every row
 * the loop did not write; a REFUSED write is none of those — it is counted
 * («مرفوض R») with the first refusal's `messageAr`, and is never reported as
 * «لا يوجد اقتراح».
 */
export function fillToast(
  filled: number,
  skipped: number,
  refused: number,
  firstRefusal: string | null,
  noSuggestionReason: string | null = null,
): string {
  if (refused > 0) {
    return `عُبِّئت ${filled} خلية · تخطّي ${skipped} · مرفوض ${refused} — ${firstRefusal}`
  }
  if (filled > 0) {
    return `عُبِّئت ${filled} خلية · تخطّي ${skipped}`
  }
  if (noSuggestionReason !== null) return `لا يوجد اقتراح — ${noSuggestionReason}`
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
  if (cell.contract_exempt) {
    // An exempt day is NOT a blank day, and saying «بلا سجل» about it would be a lie: it is
    // a day this contract is not fingerprinted on at all. It has no hours to show and no
    // segments to list, so it says so instead of saying nothing — and it says ONLY that.
    parts.push('معفى من البصمة')
    if (locked) parts.push('مقفل (DS-59)')
    return parts.join(' · ')
  }
  parts.push(cell.hours === null ? 'بلا سجل (blank)' : `${cell.hours} ساعة`)
  if (cell.source !== null) parts.push(`المصدر: ${cell.source}`)
  if (cell.corrected) parts.push('مُعدَّل — سُجّل تصحيح على هذا الدوام')
  if (cell.adjusted) parts.push('تعديل/تجاوز يدوي مطبَّق')
  // THE SEGMENTS ARE THE DAY, so the tooltip lists them: a split shift is two rows the user
  // typed, and «8 ساعات» beside them is a number whose origin the user cannot otherwise see.
  for (const segment of cell.segments) {
    const inLocal = toBusinessDateTimeLocal(new Date(segment.in_at))
    const outLocal = toBusinessDateTimeLocal(new Date(segment.out_at))
    const crossing = segment.crosses_midnight ? ' — تعبر منتصف الليل' : ''
    parts.push(`${inLocal.slice(11)}–${outLocal.slice(11)} (${SEGMENT_ORIGIN_AR[segment.origin]})${crossing}`)
  }
  if (cell.has_open_evidence) parts.push('تعارض بين الحضور المعتمد وبصمة الجهاز — غير محسوم بعد')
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
