import type { AttendanceSegment, SegmentInput, SegmentOrigin, SuggestedSegment } from '@tajwal/contracts'

/**
 * PD-673 R1 / study §14, §16, §20 — the SEGMENT ROW, as pure logic.
 *
 * NOTHING here imports React or touches a hook: T-2 (`T02DailySheet.tsx`), T-3
 * (`T03WeeklySheet.tsx`) and T-10 (`T10OfflineCapture.tsx`) all render the SAME row from these
 * functions, so the three screens cannot drift into three answers about «what does this day
 * look like». The DOM-level specs are the proof the wiring is right; this file is the proof
 * the RULES are.
 *
 * THREE QUESTIONS, THREE ANSWERS, AND THEY ARE NOT THE SAME QUESTION:
 *   1. what does the day HOLD?      → `segmentRowModel` (from the grid cell / the offline slice)
 *   2. what does the user type?     → `SegmentDraft[]` (clocks, the input shape)
 *   3. what goes on the wire?       → `toSegmentInputs` (validated by `segmentInputsSchema`)
 */

/** «ينتهي في اليوم التالي» — the plain-Arabic label for R1's `ends_next_day`. */
export const ENDS_NEXT_DAY_AR = 'ينتهي في اليوم التالي'
/** §16, WS-D: the second half of a night shift, whose IN falls after midnight. */
export const STARTS_NEXT_DAY_AR = 'يبدأ في اليوم التالي'
/** R7's fingerprint exemption, in the words a supervisor uses. */
export const EXEMPT_AR = 'معفى من البصمة'
/** §15.3: an open conflict between the approved day and the device's own evidence. */
export const CONFLICT_AR = 'تعارض بين الحضور المعتمد وبصمة الجهاز'
/** A legacy totals-only capture has no clocks at all (PD-126). R9 — NOT a blank. */
export const NO_TIMES_AR = 'بلا أوقات'

/**
 * `origin` → what a supervisor reads. CHOSEN BY THE ENUM VALUE, never by a server `messageEn`
 * and never by the raw key: `device` on a printed sheet is «من الجهاز», not `device`.
 *
 * D2 is why the fourth exists: a roster suggestion a supervisor ACCEPTED is attendance, and
 * its origin must stay visibly «مقترح مقبول من المشرف» — never a device punch, and never a
 * bare «مقترح» that a later reader cannot tell from an un-accepted suggestion.
 */
export const SEGMENT_ORIGIN_AR: Record<SegmentOrigin, string> = {
  device: 'من الجهاز',
  device_repaired: 'مصلح',
  supervisor_typed: 'يدوي',
  roster_suggestion_accepted: 'مقترح من الروستر — اعتمده المشرف',
}

/** The two clocks a supervisor types, plus R1's two midnight flags. */
export type SegmentDraft = {
  in_at: string
  out_at: string
  ends_next_day: boolean
  starts_next_day: boolean
}

export function emptyDraft(): SegmentDraft {
  return { in_at: '', out_at: '', ends_next_day: false, starts_next_day: false }
}

/**
 * THE INSTANT → CLOCK SLICE, and the reason it is a slice and not `Intl`.
 *
 * `composeFromTo` (PD-272) already composed these instants IN AMMAN, so the ISO text carries
 * Amman's own offset and the wall clock a supervisor reads is the first five characters after
 * `T` — no second timezone implementation in the client, which is the exact duplication
 * CONVENTIONS §3 exists to prevent. A segment composed at `08:00` Amman reads
 * `2026-07-15T08:00:00+03:00`; slicing gives `08:00`, and converting through the browser's
 * local zone would give whatever hour the tablet happens to be in.
 */
export function ammanClockOf(isoInstant: string): string {
  const at = isoInstant.indexOf('T')
  return at === -1 ? isoInstant.slice(0, 5) : isoInstant.slice(at + 1, at + 6)
}

/** A stored segment → the draft a supervisor would have typed to produce it. */
export function draftOfSegment(segment: AttendanceSegment): SegmentDraft {
  const inAt = ammanClockOf(segment.in_at)
  const outAt = ammanClockOf(segment.out_at)
  // R1: `ends_next_day` is the ONLY spelling of 24 h (equal clocks), and an out that reads
  // earlier than the in already means the next day by the ordering rule. Deriving the flag
  // from the two clocks — rather than trusting a boolean we would then have to re-derive on
  // the way back out — is what keeps one segment from rendering as «04:00 – 04:00».
  const endsNextDay = segment.crosses_midnight && inAt === outAt
  return { in_at: inAt, out_at: outAt, ends_next_day: endsNextDay, starts_next_day: false }
}

/** A suggestion → the draft to PREFILL, with the same 24 h spelling. */
export function draftOfSuggestion(segment: SuggestedSegment): SegmentDraft {
  const inAt = ammanClockOf(segment.in_at)
  const outAt = ammanClockOf(segment.out_at)
  return {
    in_at: inAt,
    out_at: outAt,
    ends_next_day: segment.crosses_midnight && inAt === outAt,
    starts_next_day: false,
  }
}

/** The wire shape. Only the flags a user actually set are sent — R1 refuses the two together. */
export function toSegmentInputs(drafts: readonly SegmentDraft[]): SegmentInput[] {
  return drafts.map((draft) => {
    const input: SegmentInput = { in_at: draft.in_at, out_at: draft.out_at }
    if (draft.ends_next_day) input.ends_next_day = true
    if (draft.starts_next_day) input.starts_next_day = true
    return input
  })
}

/** Is this draft complete enough to be a segment? A half-typed pair is not a claim yet. */
export function isDraftComplete(draft: SegmentDraft): boolean {
  return /^[0-2]\d:[0-5]\d$/.test(draft.in_at) && /^[0-2]\d:[0-5]\d$/.test(draft.out_at)
}

/** The refusal, in the user's own words, when a row is not yet a segment. */
export const INCOMPLETE_AR = 'اكتب وقت الدخول ووقت الخروج'

/**
 * WHAT THE ROW SHOWS — one answer for T-2, T-3 and T-10 from the same two questions.
 *
 * `exempt` comes from `GridCell.contract_exempt` (PD-673 R9, added by WS-E) and it is NOT
 * derivable from anything else on the cell, which is why it is a field: an exempt day may
 * carry stray punches the carve-out never paired, and a legacy exempt contract still has
 * payable seconds. A screen that inferred it from `segments.length` would grey out exactly
 * the wrong rows.
 */
export type SegmentRowModel = {
  /** What the row is, in the screen's own vocabulary — the render branches on this. */
  state: 'exempt' | 'device' | 'mixed' | 'accepted' | 'suggested' | 'blank' | 'legacy'
  /** The stored segments, in the order they happened (§14). */
  segments: readonly AttendanceSegment[]
  /** The proposal, when the roster offered one and no attendance exists yet. */
  suggestion: readonly SuggestedSegment[]
  /** 24 h or overnight — the crescent, so a 24 h day is never read as zero hours. */
  crossesMidnight: boolean
}

export function segmentRowModel(input: {
  contractExempt: boolean
  segments: readonly AttendanceSegment[]
  suggestion: readonly SuggestedSegment[]
  hasRecord: boolean
  timesUnknown: boolean
}): SegmentRowModel {
  const { contractExempt, segments, suggestion, hasRecord, timesUnknown } = input
  const crossesMidnight = segments.some((segment) => segment.crosses_midnight)

  // R9 first: an exempt contract-day has no attendance to correct, and offering it a clock
  // pair would be asking for a claim the contract cannot make.
  if (contractExempt) return { state: 'exempt', segments, suggestion: [], crossesMidnight: false }

  // R7/§20: a day whose segments came off a device is evidence, not a typing field. MIXED
  // means at least one device origin and at least one supervisor's, which is the day T-6
  // resolves — a screen that let a supervisor type over half of it would decide the conflict
  // in the wrong place.
  if (segments.length > 0) {
    const deviceCount = segments.filter(
      (segment) => segment.origin === 'device' || segment.origin === 'device_repaired',
    ).length
    if (deviceCount === segments.length) {
      return { state: 'device', segments, suggestion: [], crossesMidnight }
    }
    if (deviceCount > 0) return { state: 'mixed', segments, suggestion: [], crossesMidnight }
    return { state: 'accepted', segments, suggestion: [], crossesMidnight }
  }

  // §15: a totals-only record has hours and no clocks. It is NOT a blank row and NOT an
  // editable clock pair — the hours are real and there is no IN to edit.
  if (hasRecord && timesUnknown) {
    return { state: 'legacy', segments, suggestion: [], crossesMidnight: false }
  }
  if (hasRecord) return { state: 'accepted', segments, suggestion: [], crossesMidnight }
  if (suggestion.length > 0) return { state: 'suggested', segments, suggestion, crossesMidnight }
  return { state: 'blank', segments, suggestion, crossesMidnight }
}

/** Can the supervisor type into this row at all? Device and mixed rows are T-6's job. */
export function isRowEditable(model: SegmentRowModel): boolean {
  return model.state === 'suggested' || model.state === 'blank' || model.state === 'accepted' || model.state === 'legacy'
}

/**
 * A SPLIT DAY — §16/D7's `08:00–12:00 · 14:00–18:00`, and the one case where the inline pair is
 * not an editing target at all.
 *
 * THE DATA LOSS THIS PREVENTS. The inline fast path accepts ONE pair. Before this rule, a day
 * that already held two or more periods rendered its FIRST pair into the two clocks, so the
 * supervisor's second period was invisible and the next Enter wrote a one-segment body that
 * REPLACED the day (`putRecordSegmentsSchema` replaces rather than appends): two periods
 * silently became one, on T-2 and on the tablet alike. The write is destructive, so the row
 * cannot be allowed to offer the act that performs it.
 *
 * COUNTS THE PROPOSAL TOO, and not only the stored segments: an untouched row whose roster
 * proposal carries two periods is the same trap one keystroke earlier — Enter would have
 * accepted the first pair and dropped the second on the way to the server.
 */
export function isSplitDay(model: SegmentRowModel): boolean {
  return model.segments.length > 1 || (model.segments.length === 0 && model.suggestion.length > 1)
}

/**
 * What Enter / tap does on this row. A split day has ONE honest act — open the sheet, which
 * carries every period — so the shared cell asks here instead of deciding inline, and a
 * one-period row keeps the fast path.
 */
export function inlineActionOf(model: SegmentRowModel): 'accept' | 'open-sheet' {
  return isSplitDay(model) ? 'open-sheet' : 'accept'
}

/** The one-line summary under the clocks, chosen by state — never an enum key. */
export function segmentSummaryAr(model: SegmentRowModel): string | null {
  if (model.state === 'exempt') return EXEMPT_AR
  if (model.state === 'device') return 'أوقات البصمة — تُراجَع في جهاز الحضور'
  if (model.state === 'mixed') return CONFLICT_AR
  if (model.state === 'legacy') return NO_TIMES_AR
  if (model.state === 'suggested') return 'مقترح من الروستر — اعتمده المشرف'
  return null
}
