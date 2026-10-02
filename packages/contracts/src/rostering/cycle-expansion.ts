import { boundarySplit } from './shift-type.js'
import type { BoundaryRole, DayKind } from './pattern.js'

/**
 * The pure half of the cycle generator (FR-ROS-3a, PD-69, PD-73) — one `cycle_definition`
 * turned into per-date shapes. It lives in `@tajwal/contracts` so the server generator
 * (`api/src/operations/rostering/generator/`) and R-2's 28-day preview run THE SAME
 * arithmetic: two copies of the boundary-day rule is two places for it to drift, which is
 * exactly how R-2's preview once showed a 12 h entry Sunday and a rest exit Sunday while the
 * generator wrote 6 h on both.
 *
 * `generator/boundary.ts` and `generator/cycle.ts` re-export from here; the holiday overlay
 * (`applyHolidayCalendar`) stays server-side because it needs a calendar.
 *
 * PD-73, THE CORRECTED SHAPE. `spec.md` §2.1's pseudocode is wrong (it tests `if slot is
 * rest` before the boundary branch, which drops a block's outgoing half). The shape here is
 * the one `gate.md`, the committed corpus fixture and DECISIONS.md PD-73 all state instead:
 *
 *   walk the cycle's own segments in order. For the date at `cycleIndex(date)`:
 *     - `posInSegment === 0` (the FIRST day of whatever segment this is) is a boundary
 *       day. Look at both segments meeting on it: the one STARTING (`entryDay` of its
 *       shift, if it has one) and the one that just ENDED (`exitDay` of ITS shift, if it
 *       has one and if that shift actually leaves something behind — PD-69/PD-73).
 *         - starting is work, ending was rest (or nothing): the day is the ENTRY half.
 *         - starting is rest, ending was work: the day is the EXIT half (PD-73).
 *         - both are work (a cycle with no rest between two different shifts): one crew
 *           does both halves and the day is whole again — `boundary_role = 'both'`.
 *         - both are rest (or nothing left a half behind): plain rest.
 *     - `posInSegment > 0` inside a work segment is an INTERIOR day: the whole nominal
 *       shift, never split.
 *     - `posInSegment > 0` inside a rest segment is plain rest.
 *
 * `crewOffset` reads the SAME sequence a number of days EARLIER: offset K, on date D,
 * stands at `mod((D − anchor) − K, length)`.
 */

export type CycleShiftWindow = {
  window_start: string
  window_end: string
  handover_moment: string | null
  /** The shift's own nominal length in seconds — CHECKed equal to its window in 0200. */
  nominal_seconds: number
}

export type BoundaryDayShape = {
  seconds: number
  day_kind: DayKind & ('work' | 'rest')
  boundary_split: boolean
  boundary_role: BoundaryRole | null
}

/** A day with no shift on it at all: a rest day, in full. */
export const PLAIN_REST: BoundaryDayShape = {
  seconds: 0,
  day_kind: 'rest',
  boundary_split: false,
  boundary_role: null,
}

/** `{outgoing, incoming}` in seconds — `boundarySplit()`'s own arithmetic, named locally. */
function rawSplit(shift: CycleShiftWindow): { outgoing: number; incoming: number; splits: boolean } {
  const split = boundarySplit(shift)
  return { outgoing: split.outgoing_seconds, incoming: split.incoming_seconds, splits: split.splits }
}

/**
 * The FIRST day of a work block — the crew arriving. `null` when nothing is left for the
 * arriving crew to book (a handover on the window's own end): `pattern_day_rest_is_empty`
 * (migration 0200) refuses a `work` row with `0` seconds, so this day falls through to
 * whatever its own slot says instead (plain rest, in the ordinary two-segment cycle).
 */
export function entryDay(shift: CycleShiftWindow): BoundaryDayShape | null {
  const { incoming, splits } = rawSplit(shift)
  if (incoming <= 0) return null
  return {
    seconds: incoming,
    day_kind: 'work',
    boundary_split: splits,
    boundary_role: splits ? 'incoming' : null,
  }
}

/** An INTERIOR day of a work block — neither its entry nor the boundary day after it ends. */
export function interiorDay(shift: CycleShiftWindow): BoundaryDayShape {
  return {
    seconds: shift.nominal_seconds,
    day_kind: 'work',
    boundary_split: false,
    boundary_role: null,
  }
}

/**
 * The day AFTER a work block ends (PD-73) — the crew leaving. `null` when the shift
 * transferred whole on its ENTRY day already (no handover, or a handover on the window's
 * own start): there is no half left over, so the following day stays whatever its own
 * slot says, unmarked and untouched.
 */
export function exitDay(shift: CycleShiftWindow): BoundaryDayShape | null {
  const { outgoing, splits } = rawSplit(shift)
  if (outgoing <= 0) return null
  return {
    seconds: outgoing,
    day_kind: 'work',
    boundary_split: splits,
    boundary_role: splits ? 'outgoing' : null,
  }
}

/**
 * The clock window a generated day covers: a split entry day runs handover → window end, a
 * split exit day window start → handover, every other work day the shift's whole window.
 */
export function boundaryDayWindow(
  shift: Pick<CycleShiftWindow, 'window_start' | 'window_end' | 'handover_moment'>,
  role: BoundaryRole | null,
): { start: string; end: string } {
  if (shift.handover_moment !== null) {
    if (role === 'incoming') return { start: shift.handover_moment, end: shift.window_end }
    if (role === 'outgoing') return { start: shift.window_start, end: shift.handover_moment }
  }
  return { start: shift.window_start, end: shift.window_end }
}

export type CycleSegmentInput = { shift_type_id: string | null; days: number }

export type GeneratedDay = {
  date: string
  day_kind: DayKind
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: BoundaryRole | null
}

/** Positive modulo — `mod(-3, 14) === 11`, never a negative index into the sequence. */
function mod(n: number, m: number): number {
  return ((n % m) + m) % m
}

function utcMillis(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)
}

const MS_PER_DAY = 86_400_000

/** Calendar days from `from` to `to` — negative when `to` precedes `from`. Pure date math. */
export function cycleDaysBetween(from: string, to: string): number {
  return Math.round((utcMillis(to) - utcMillis(from)) / MS_PER_DAY)
}

/** `cycleAddDays('2026-01-31', 1) === '2026-02-01'`. */
export function cycleAddDays(date: string, n: number): string {
  return new Date(utcMillis(date) + n * MS_PER_DAY).toISOString().slice(0, 10)
}

/** Every date in `[from, to]`, inclusive at both ends — spec §2.1's own range. */
export function* cycleEachDate(from: string, to: string): Generator<string> {
  for (let date = from; date <= to; date = cycleAddDays(date, 1)) yield date
}

type Segment = { shiftTypeId: string | null; days: number; startIndex: number }

function buildSegments(sequence: readonly CycleSegmentInput[]): Segment[] {
  let offset = 0
  const segments: Segment[] = []
  for (const item of sequence) {
    segments.push({ shiftTypeId: item.shift_type_id, days: item.days, startIndex: offset })
    offset += item.days
  }
  return segments
}

function segmentAt(
  segments: readonly Segment[],
  index: number,
): { segment: Segment; posInSegment: number; ordinal: number } {
  for (const [ordinal, segment] of segments.entries()) {
    if (index >= segment.startIndex && index < segment.startIndex + segment.days) {
      return { segment, posInSegment: index - segment.startIndex, ordinal }
    }
  }
  throw new Error(`cycle index ${index} falls outside the cycle's own segments`)
}

function requireShift(shifts: ReadonlyMap<string, CycleShiftWindow>, id: string): CycleShiftWindow {
  const shift = shifts.get(id)
  if (!shift) throw new Error(`shift type ${id} was not loaded before generation`)
  return shift
}

export type ExpandCycleOptions = {
  anchorDate: string
  cycleLengthDays: number
  sequence: readonly CycleSegmentInput[]
  crewOffset: number
  /** Every shift type the sequence names, keyed by id — loaded once by the caller. */
  shifts: ReadonlyMap<string, CycleShiftWindow>
  from: string
  to: string
}

/** One date's row, walking the cycle at the shape documented above. */
function dayAt(date: string, segments: readonly Segment[], options: ExpandCycleOptions): GeneratedDay {
  const index = mod(cycleDaysBetween(options.anchorDate, date) - options.crewOffset, options.cycleLengthDays)
  const { segment, posInSegment, ordinal } = segmentAt(segments, index)

  if (posInSegment > 0) {
    const shape = segment.shiftTypeId
      ? interiorDay(requireShift(options.shifts, segment.shiftTypeId))
      : PLAIN_REST
    return {
      date,
      day_kind: shape.day_kind,
      seconds: shape.seconds,
      shift_type_id: shape.day_kind === 'work' ? segment.shiftTypeId : null,
      boundary_split: shape.boundary_split,
      boundary_role: shape.boundary_role,
    }
  }

  // posInSegment === 0: a boundary day. Ask both halves what they leave here.
  const previous = segments[mod(ordinal - 1, segments.length)]!
  const incoming = segment.shiftTypeId ? entryDay(requireShift(options.shifts, segment.shiftTypeId)) : null
  const outgoing = previous.shiftTypeId ? exitDay(requireShift(options.shifts, previous.shiftTypeId)) : null

  if (incoming && outgoing) {
    // A cycle with no rest between two work segments (migration 0200's degenerate case):
    // one crew does both halves and the day is whole again.
    return {
      date,
      day_kind: 'work',
      seconds: incoming.seconds + outgoing.seconds,
      shift_type_id: segment.shiftTypeId,
      boundary_split: true,
      boundary_role: 'both',
    }
  }
  if (incoming) {
    return {
      date,
      day_kind: incoming.day_kind,
      seconds: incoming.seconds,
      shift_type_id: segment.shiftTypeId,
      boundary_split: incoming.boundary_split,
      boundary_role: incoming.boundary_role,
    }
  }
  if (outgoing) {
    return {
      date,
      day_kind: outgoing.day_kind,
      seconds: outgoing.seconds,
      shift_type_id: previous.shiftTypeId,
      boundary_split: outgoing.boundary_split,
      boundary_role: outgoing.boundary_role,
    }
  }
  return { date, day_kind: PLAIN_REST.day_kind, seconds: PLAIN_REST.seconds, shift_type_id: null, boundary_split: false, boundary_role: null }
}

/** `pattern_day` rows for `[from, to]` at one crew offset — one row per calendar date. */
export function expandCycle(options: ExpandCycleOptions): GeneratedDay[] {
  const segments = buildSegments(options.sequence)
  const days: GeneratedDay[] = []
  for (const date of cycleEachDate(options.from, options.to)) {
    days.push(dayAt(date, segments, options))
  }
  return days
}
