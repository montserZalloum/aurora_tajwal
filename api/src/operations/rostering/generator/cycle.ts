import type { BoundaryRole, DayKind } from '@tajwal/contracts'
import { PLAIN_REST, entryDay, exitDay, interiorDay, type ShiftWindow } from './boundary.js'

/**
 * Turns one `cycle_definition` row into `pattern_day` rows for a date range at one crew
 * offset — the pure half of the generator, with no database in it (`generator/yearly-plan.ts`
 * is the DB orchestration around this).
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
 *         - starting is rest, ending was work: the day is the EXIT half (PD-73 — this is
 *           the day the naive pseudocode drops, because it tests `slot is rest` first and
 *           never asks what the block behind it left there).
 *         - both are work (a cycle with no rest between two different shifts): one crew
 *           does both halves and the day is whole again — `boundary_role = 'both'`
 *           (migration 0200's own comment on the column).
 *         - both are rest (or nothing left a half behind): plain rest.
 *     - `posInSegment > 0` inside a work segment is an INTERIOR day: the whole nominal
 *       shift, never split, whichever day of the block it is — including the block's own
 *       last calendar day, which is NOT where the outgoing half goes (that is the day
 *       after, handled by the case above when THAT date is walked).
 *     - `posInSegment > 0` inside a rest segment is plain rest.
 *
 * `crew_offset` reads the SAME sequence a number of days EARLIER: crew offset K, on date
 * D, stands where the offset-0 crew stood `K` days ago (`cycleIndex = mod((D − anchor) −
 * K, length)`) — so B1 (offset 7) is where A1 (offset 0) was standing a week back, and the
 * day A1's block ENDS is the day B1's own block, seven days further along, is doing the
 * SAME calendar thing A1 did seven days earlier at what was then A1's own entry — which is
 * why both book a half-shift on the same boundary date, one arriving and one leaving. This
 * is sign-INSENSITIVE on Phosphate's 14-day fixed cycles (offset 7 is exactly half of 14,
 * so `+7 ≡ −7 mod 14`) but NOT on the 28-day flipping cycle at offset 7 or 21 (case B3):
 * `generatePlan`'s cell-for-cell walk against the corpus fixture is what caught the sign
 * the 14-day cycles could not.
 */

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

function parseYmd(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number)
  return [y ?? 0, m ?? 1, d ?? 1]
}

function utcMillis(date: string): number {
  const [y, m, d] = parseYmd(date)
  return Date.UTC(y, m - 1, d)
}

const MS_PER_DAY = 86_400_000

/** Calendar days from `from` to `to` — negative when `to` precedes `from`. Pure date math. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcMillis(to) - utcMillis(from)) / MS_PER_DAY)
}

/** `addDays('2026-01-31', 1) === '2026-02-01'`. */
export function addDays(date: string, n: number): string {
  return new Date(utcMillis(date) + n * MS_PER_DAY).toISOString().slice(0, 10)
}

/** Every date in `[from, to]`, inclusive at both ends — spec §2.1's own range. */
export function* eachDate(from: string, to: string): Generator<string> {
  for (let date = from; date <= to; date = addDays(date, 1)) yield date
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

function requireShift(shifts: ReadonlyMap<string, ShiftWindow>, id: string): ShiftWindow {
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
  shifts: ReadonlyMap<string, ShiftWindow>
  from: string
  to: string
}

/** One date's row, walking the cycle at the shape documented above. */
function dayAt(date: string, segments: readonly Segment[], options: ExpandCycleOptions): GeneratedDay {
  const index = mod(daysBetween(options.anchorDate, date) - options.crewOffset, options.cycleLengthDays)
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
  for (const date of eachDate(options.from, options.to)) {
    days.push(dayAt(date, segments, options))
  }
  return days
}

/**
 * spec §2.1's last pseudocode line: "apply holiday_calendar: a date that is a holiday
 * becomes (date, public_holiday, the same seconds)" — the step `expandCycle` above does
 * not do, because it has no calendar to consult (`generator/yearly-plan.ts` loads
 * `holiday`/`holiday_calendar` for the range and passes the resulting date set in here).
 *
 * PD-66, exactly: a holiday converts a `work` day only. `seconds`, `shift_type_id` and the
 * boundary flags never move — only `day_kind` — the same predicate
 * `calendar-support.ts#convertPatternDaysToHoliday` applies to the retroactive path, so a
 * day generated straight into an already-populated calendar and a day converted after the
 * fact land in the identical shape.
 */
export function applyHolidayCalendar(
  days: readonly GeneratedDay[],
  holidayDates: ReadonlySet<string>,
): GeneratedDay[] {
  if (holidayDates.size === 0) return [...days]
  return days.map((day) =>
    day.day_kind === 'work' && holidayDates.has(day.date) ? { ...day, day_kind: 'public_holiday' } : day,
  )
}
