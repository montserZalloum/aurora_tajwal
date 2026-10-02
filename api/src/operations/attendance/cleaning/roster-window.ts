import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import { BUSINESS_TIMEZONE, toBusinessDate } from '../../../platform/time.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is open, the app pool otherwise. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

export type RosterWindow = { windowEnd: string; crossesMidnight: boolean } | null

/**
 * The roster's expected out-time for (person, date) — §2.6's `roster_window` disambiguation,
 * and c6's "with the roster's suggested out-time" on the queue item's evidence.
 *
 * Read through `rostering_shift_windows()` (0745), which resolves the day-level override
 * layer (`rostering_day_overrides()`: an approved coverage exception, then the flip's
 * transition day) BEFORE the covering segment's `pattern_day` → `shift_type` — the same
 * precedence the projection walk and therefore classification use. Keyed by person
 * (pairing runs before attribution, so no contract is consulted).
 *
 * `null` when no window covers the date — the evidence still carries the key, with a null
 * value, never an absent one (c6 asserts the two witnesses' evidence key sets are identical).
 */
export async function rosterWindowEndFor(personId: string, date: string): Promise<RosterWindow> {
  const { rows } = await queryable().query<{ window_end: string; crosses_midnight: boolean }>(
    `SELECT w.window_end::text AS window_end, w.crosses_midnight
       FROM rostering_shift_windows(ARRAY[$1]::text[], $2::date, $2::date) w
      ORDER BY w.source, w.employment_contract_id
      LIMIT 1`,
    [personId, date],
  )
  const row = rows[0]
  return row ? { windowEnd: row.window_end, crossesMidnight: row.crosses_midnight } : null
}

/** The shift window covering one (person, date): the `shift_type` columns §2.6's
 *  `roster_window` rule reads, through `pattern_assignment` → `pattern_day` → `shift_type`. */
export type RosterShiftWindow = {
  /** `HH:MM:SS`, Amman wall clock (a `time` column read back as text). */
  windowStart: string
  windowEnd: string
  crossesMidnight: boolean
}

/**
 * §2.6's roster lookup, batch-shaped: one query for every (person, date) a pairing run can
 * ask about, so `runPairingMachine` — a synchronous, pure function — never touches the
 * database. Keyed personId → entryDate → window. A rest day (or a date no segment covers)
 * is simply ABSENT: no expected shift, no disambiguation, and the caller falls back to the
 * plain state machine. Resolved by `rostering_shift_windows()` exactly as
 * `rosterWindowEndFor` above: an approved coverage exception's own window first (a 24-hour
 * cover is 06:00 → 06:00), a rest override removes the window, the segment's shift otherwise.
 *
 * DETERMINISTIC UNDER AMBIGUITY: `pattern_assignment_no_overlap` (0200) is per
 * `employment_contract_id`, not per person — a person holding two concurrently active
 * contracts can carry two assignments whose patterns cover the same date. When those
 * resolve to DISTINCT `(window_start, window_end, crosses_midnight)` tuples, §2.6's
 * "expected shift window" has no defensible reading for that day, and picking one in
 * unspecified SQL row order would make pairing depend on physical row order. So the day is
 * left ABSENT from the result — no window, no rescue — unless every active work window for
 * the person/date is the SAME tuple (identical duplicates collapse; one contract's single
 * window is the common case).
 */
export async function rosterShiftWindowsFor(
  personIds: readonly string[],
  fromDate: string,
  toDate: string,
): Promise<Map<string, Map<string, RosterShiftWindow>>> {
  const windows = new Map<string, Map<string, RosterShiftWindow>>()
  if (personIds.length === 0) return windows
  const { rows } = await queryable().query<{
    person_id: string
    date: string
    window_start: string
    window_end: string
    crosses_midnight: boolean
  }>(
    `SELECT w.person_id, w.date::text AS date,
            w.window_start::text AS window_start, w.window_end::text AS window_end,
            w.crosses_midnight
       FROM rostering_shift_windows($1::text[], $2::date, $3::date) w`,
    [[...personIds], fromDate, toDate],
  )
  const tuplesByDate = new Map<string, Map<string, Map<string, RosterShiftWindow>>>()
  for (const row of rows) {
    let byDate = tuplesByDate.get(row.person_id)
    if (!byDate) {
      byDate = new Map()
      tuplesByDate.set(row.person_id, byDate)
    }
    let tuples = byDate.get(row.date)
    if (!tuples) {
      tuples = new Map()
      byDate.set(row.date, tuples)
    }
    const window: RosterShiftWindow = {
      windowStart: row.window_start,
      windowEnd: row.window_end,
      crossesMidnight: row.crosses_midnight,
    }
    tuples.set(`${row.window_start}|${row.window_end}|${row.crosses_midnight}`, window)
  }
  for (const [personId, byDate] of tuplesByDate) {
    for (const [date, tuples] of byDate) {
      if (tuples.size !== 1) continue // two readings of the day's shift — no rescue today
      let byDateOut = windows.get(personId)
      if (!byDateOut) {
        byDateOut = new Map()
        windows.set(personId, byDateOut)
      }
      byDateOut.set(date, [...tuples.values()][0]!)
    }
  }
  return windows
}

/**
 * The window's own length in seconds — `shift_type`'s nominal arithmetic (0200): a window
 * whose end equals its start is a whole day (the 24-hour coverage day), otherwise the
 * offset from start to end, wrapping midnight when the window crosses it.
 */
export function windowSeconds(window: RosterShiftWindow): number {
  const start = secondsOf(window.windowStart)
  const end = secondsOf(window.windowEnd)
  if (start === end) return 86_400
  return end > start ? end - start : end + 86_400 - start
}

const wallClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** Seconds since midnight on the punch's own Amman day — computation-only, like
 *  `toBusinessDate`; nothing is stored in this form. */
function ammanSecondsOfDay(at: Date): number {
  const [h, m, s] = wallClock.format(at).split(':').map(Number)
  return h! * 3600 + m! * 60 + s!
}

function secondsOf(wallTime: string): number {
  const [h, m, s] = wallTime.split(':').map(Number)
  return h! * 3600 + m! * 60 + (s ?? 0)
}

/** The Amman date one day after `date` (yyyy-MM-dd) — pure date arithmetic. */
function nextBusinessDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (negative when `to` is earlier) — pure date arithmetic. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000)
}

/**
 * `withinRosterWindow` WIDENED by a tolerance on both ends — study §16's shift-grouping
 * test («a segment belongs to roster day D when its IN is inside D's shift window, extended
 * by `grace_policy.shift_grouping_tolerance`»), and the half of the grouping rule that lives
 * beside the window arithmetic rather than in the grouping function itself.
 *
 * `withinRosterWindow` above is §2.6's UNWIDENED reading and stays exactly as it is: it
 * decides whether a held same-state punch duplicates the open shift, where any tolerance
 * would admit a second shift's check-in as a duplicate. This one only ever answers "which
 * roster day does this check-in belong to", so widening is the whole point.
 *
 * The comparison is made on ONE number — the punch's offset from the window's anchor
 * midnight, which may be negative (the day before) or past 86 400 (the day after). That
 * single scalar is what makes a night window answer for BOTH its own evening and the small
 * hours after midnight without a second code path, and what lets the tolerance widen
 * across the midnight seam (a 22:00 → 02:00 window widened by 2 h owns 03:00).
 *
 * A window whose start equals its end is the 24-hour coverage day, and it is read as the
 * LITERAL window — `start` on the anchor day through the same clock time on the NEXT day —
 * exactly as the crossing branch below reads a night window. Reading it instead as "the
 * anchor day 00:00–24:00" would drop the tail hours the shift actually covers, so a 06:00 →
 * 06:00 cover would stop claiming the 05:00 check-in on the following morning that belongs
 * to it, while a 22:00 → 02:00 night kept its tail. One rule, one shape.
 */
export function withinRosterWindowWidened(
  punchedAt: string,
  entryDate: string,
  window: RosterShiftWindow,
  toleranceHours: number,
): boolean {
  const at = new Date(punchedAt)
  const offset = daysBetween(entryDate, toBusinessDate(at)) * 86_400 + ammanSecondsOfDay(at)
  const start = secondsOf(window.windowStart)
  const end = secondsOf(window.windowEnd)
  const [baseStart, baseEnd] =
    start === end || window.crossesMidnight ? [start, 86_400 + end] : [start, end]
  const tolerance = Math.max(0, toleranceHours) * 3600
  return offset >= baseStart - tolerance && offset <= baseEnd + tolerance
}

/**
 * Is `punchedAt` inside the expected shift window ANCHORED ON `entryDate` — the pending-in's
 * own day? `[windowStart, windowEnd]` on that date, the end pushed one day when the shift
 * crosses midnight. This is the whole of §2.6's «the pending-in's expected shift window
 * decides»: a same-state punch inside the open shift's window cannot be a new shift (it is a
 * duplicate — a re-punch or a mis-stated exit attempt), and one outside it can only be the
 * next shift starting. Exact instants in, exact instants compared — no rounding, no timezone
 * attachment to anything persisted (§2.1/PD-161).
 */
export function withinRosterWindow(
  punchedAt: string,
  entryDate: string,
  window: RosterShiftWindow,
): boolean {
  const at = new Date(punchedAt)
  const date = toBusinessDate(at)
  const seconds = ammanSecondsOfDay(at)
  const start = secondsOf(window.windowStart)
  const end = secondsOf(window.windowEnd)
  if (!window.crossesMidnight) {
    return date === entryDate && seconds >= start && seconds <= end
  }
  return (
    (date === entryDate && seconds >= start) ||
    (date === nextBusinessDate(entryDate) && seconds <= end)
  )
}
