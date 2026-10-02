import type { SuggestedSegment, SuggestedSegmentNullReason } from '@tajwal/contracts'
import { boundaryDayWindow } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { toBusinessDate } from '../../../platform/time.js'
import { rosterDays, type RosterDay } from '../../rostering/index.js'
import { composeFromTo } from '../offline/offline-capture.js'

/**
 * `suggestedSegments(contract, date)` — THE SUGGESTED SEGMENTS FOR ONE CONTRACT-DAY, OR THE
 * REASON THERE ARE NONE (PD-673 R5, study §14, WS-A spike §3).
 *
 * THE ONE RULE THIS MODULE EXISTS TO KEEP: A SUGGESTION IS WRITTEN ONLY FROM A WINDOW WHOSE
 * LENGTH IS `roster_seconds`. Everything else is a refusal with a named reason. It is a
 * refusal rather than a best guess because the alternative is measured, known and worse:
 * on a boundary half-day `rostering_shift_windows()` returns the WHOLE shift window, so a
 * derivation that only asked «did a window resolve?» would suggest twelve hours for a
 * six-hour day — 74/74 times in 2026-09 (spike §3.5, finding 1). A supervisor who accepted
 * that would type a fabricated pair of clocks into a system whose entire purpose is to
 * stop fabricated hours being paid.
 *
 * WHY THIS COMPOSES THE TWO SQL FUNCTIONS INSTEAD OF RE-DERIVING ROSTERING: §5 and R1 both
 * forbid a fourth walk over the override-first precedence. `rostering_day()` is the walk
 * (contract ids in), `rostering_shift_windows()` is the pairing read (PERSON ids in, one row
 * per contract out). The only thing added on top is the length agreement between them, which
 * is a comparison between two answers, not a third answer.
 *
 * THE GATES, IN ORDER, AND WHY THE ORDER IS THE ONE IT IS:
 *
 *   1. `day_kind` FIRST, before the window is even looked at. A `public_holiday` day
 *      returns a window in all 277 contract-days measured in 2026-09 (spike §3.5, finding 3),
 *      so gating on the window would put working hours on every public holiday.
 *   2. `windows_disagree` NEXT, before the length check, because it is a statement about the
 *      ROSTER being ambiguous for a person rather than about one contract's window.
 *   3. `boundaryDayWindow()` only for a `boundary_split` day, and only when a handover
 *      exists to split on.
 *   4. The length check LAST, on the FINAL window — the half, not the whole.
 *
 * The order is a cascade of refusals, and each refusal is a `return` rather than a flag, so
 * a reader can see the whole decision by reading top to bottom with no nesting.
 */

/** The window a contract-day resolves to, plus the split point when the shift has one. */
type ResolvedWindow = {
  /** Whose shift this is — the grain `windows_disagree` is judged at. */
  person_id: string
  employment_contract_id: string
  window_start: string
  window_end: string
  handover_moment: string | null
  /**
   * `pattern_day.boundary_role` (`0200:277-280`, CHECK `incoming|outgoing|both`) — WHICH
   * half of a split shift this day is, and `null` when the day is not described by a pattern
   * row (an override, a transition day, a coverage exception, or a non-split day).
   */
  boundary_role: 'incoming' | 'outgoing' | 'both' | null
}

/** What the caller gets: the segments, or the reason there are none — never both, never neither. */
export type SuggestedSegmentsForDay =
  | { segments: readonly SuggestedSegment[]; reason: null }
  | { segments: null; reason: SuggestedSegmentNullReason }

const REFUSE = (reason: SuggestedSegmentNullReason): SuggestedSegmentsForDay => ({
  segments: null,
  reason,
})

const OFFER = (inAt: string, outAt: string): SuggestedSegmentsForDay => {
  const crosses = toBusinessDate(new Date(outAt)) !== toBusinessDate(new Date(inAt))
  return {
    segments: [{ in_at: inAt, out_at: outAt, crosses_midnight: crosses }],
    reason: null,
  }
}

/** `HH:mm` → seconds, for the ONLY length comparison this module makes. */
function secondsOfClock(clock: string): number {
  const [h, m] = clock.split(':').map(Number)
  return (h ?? 0) * 3600 + (m ?? 0) * 60
}

/**
 * The span a window covers, WRAPPED AROUND MIDNIGHT — and the wrap is the whole function.
 *
 * A `window_end` earlier than its `window_start` is not a negative shift, it is a shift that
 * ends the next morning, so a difference of zero or less gains a day. This single rule gives
 * all three cases the right answer from one expression: 22:00→06:00 is −16 h and becomes
 * 8 h; 06:00→06:00 is 0 and becomes 24 h (R1's equal-clocks spelling); 08:00→16:00 is
 * already positive and is left alone. Computing it the other way round — `end - start` with a
 * `> 0` guard — silently reports every overnight window as a negative length, which reads as
 * «no window resolved» and loses a night shift entirely.
 */
function windowSeconds(window: { start: string; end: string }): number {
  const seconds = secondsOfClock(window.end) - secondsOfClock(window.start)
  return seconds > 0 ? seconds : seconds + 86_400
}

/**
 * THE BOUNDARY HALF, TAKEN FROM `pattern_day.boundary_role` — AND NEVER GUESSED.
 *
 * `boundary_split` (PD-99) says a shift was divided between two crews. `pattern_day` also
 * says WHICH half (`0200:277-280`, CHECK `incoming|outgoing|both`), and that column is the
 * whole answer. `boundaryDayWindow()` then does what it exists to do — turn a shift and a
 * role into a clock pair — so the six-hour half is the SAME six hours the cycle expansion
 * produces and a change to one cannot miss the other.
 *
 * `both` IS THE ONE CASE THAT IS NOT A HALF, and the cycle expansion is explicit about it
 * (`cycle-expansion.ts:228-238`): a cycle with no rest between two work segments leaves the
 * day WHOLE again, `seconds = incoming + outgoing`. So `both` is the full window, which is
 * exactly what `boundaryDayWindow(shift, null)` returns — passed through, not special-cased.
 *
 * A `null` role WITH a `boundary_split` day is the refusal. It means the day is split but
 * nothing on it says which half, and offering one of the two would be inventing a pair of
 * clock times. This is what an earlier version of this function did NOT do: it tried both
 * halves and took the first whose length matched `roster_seconds`, which on a symmetric
 * 12:00 handover silently returned the `incoming` half for every split day. The role column
 * was already joined in; the arithmetic was standing in for data that was sitting right
 * there.
 */
function resolveBoundaryWindow(
  shift: ResolvedWindow,
): { window: ResolvedWindow } | { noWindow: true } {
  // A missing role is `noWindow`, NOT `mismatch`. The two refusals answer different questions
  // and the report has to tell them apart: «there is no window to suggest» against «there is
  // a window and it disagrees with the roster». Collapsing them would file a split day with
  // no role under a reason about arithmetic, which is what a supervisor reads first.
  if (shift.boundary_role === null) return { noWindow: true }
  const half = boundaryDayWindow(shift, shift.boundary_role === 'both' ? null : shift.boundary_role)
  return { window: { ...shift, window_start: half.start, window_end: half.end } }
}

/**
 * THE BATCHED READ, and the only SQL this module adds.
 *
 * `rostering_shift_windows()` is called with the PERSON ids, because that is what it takes
 * (`0745:692`) and because pairing keys on person. It returns one row per CONTRACT — and
 * crucially, per contract of those people, NOT only the contracts the caller asked about, so
 * one statement answers the `windows_disagree` question for every person in the column.
 *
 * The function's own seven columns stop at `source`: no `handover_moment`, no boundary role.
 * Both are joined back from the `pattern_day` behind the same `(contract, person, date)`,
 * every join LEFT, because a coverage exception names its own window with no shift type
 * behind it and an absent role there means «not described by a pattern row» — which is a
 * different statement from a missing row.
 *
 * THE PATTERN JOIN IS A LATERAL WITH `LIMIT 1` — belt-and-braces over a guarantee the schema
 * already makes. `pattern_assignment_no_overlap` (`0200:375-379`) is an EXCLUDE constraint on
 * `(employment_contract_id =, daterange(valid_from, valid_to, '[)') &&)`, so two assignments
 * of the same contract cannot cover the same date and the join is provably one-to-one. The
 * LATERAL is kept anyway, with `ORDER BY pa.valid_from DESC, pa.id`, for the case where that
 * constraint is ever relaxed: without it, two rows would make `byContract.set` keep whichever
 * came last, and a day's suggestion would change when the planner touched an unrelated
 * assignment. `suggested-segments-loader.spec.ts` asserts both halves — that the constraint
 * holds, and that the read is one row per contract-date.
 *
 * ONE statement for the whole column (`Ctrl+D` asks for a whole department) — never one per
 * contract, for the same reason `rosterDays` is batched: a fill over 40 men that issued 40
 * window reads would be a fill over 40 round trips.
 */
type WindowDbRow = {
  person_id: string
  employment_contract_id: string
  window_start: string
  window_end: string
  handover_moment: string | null
  boundary_role: 'incoming' | 'outgoing' | 'both' | null
}

/** Windows keyed by contract, plus the per-person index `windows_disagree` is judged on. */
export type LoadedWindows = {
  byContract: Map<string, ResolvedWindow>
  byPerson: Map<string, ResolvedWindow[]>
}

export async function loadWindows(
  personIds: readonly string[],
  date: string,
): Promise<LoadedWindows> {
  const byContract = new Map<string, ResolvedWindow>()
  const byPerson = new Map<string, ResolvedWindow[]>()
  if (personIds.length === 0) return { byContract, byPerson }

  const { rows } = await appPool().query<WindowDbRow>(
    `SELECT w.person_id,
            w.employment_contract_id,
            to_char(w.window_start, 'HH24:MI')       AS window_start,
            to_char(w.window_end,   'HH24:MI')       AS window_end,
            to_char(st.handover_moment, 'HH24:MI')   AS handover_moment,
            pd.boundary_role
       FROM rostering_shift_windows($1::text[], $2::date, $2::date) w
       LEFT JOIN LATERAL (
         SELECT pa.roster_pattern_id
           FROM pattern_assignment pa
          WHERE pa.employment_contract_id = w.employment_contract_id
            AND pa.person_id = w.person_id
            AND w.date >= pa.valid_from
            AND (pa.valid_to IS NULL OR w.date < pa.valid_to)
          ORDER BY pa.valid_from DESC, pa.id
          LIMIT 1
       ) pa ON true
       LEFT JOIN pattern_day pd
              ON pd.roster_pattern_id = pa.roster_pattern_id
             AND pd.date = w.date
       LEFT JOIN shift_type st ON st.id = pd.shift_type_id`,
    [personIds, date],
  )
  for (const row of rows) {
    // A day with no window is NO ROW at all (`0745:725-739` unions two sets, it does not
    // left-join a nullable window), so a contract missing from this map is the
    // `no_window_resolved` case and the code says so explicitly rather than defaulting.
    const window: ResolvedWindow = {
      person_id: row.person_id,
      employment_contract_id: row.employment_contract_id,
      window_start: row.window_start,
      window_end: row.window_end,
      handover_moment: row.handover_moment,
      boundary_role: row.boundary_role,
    }
    byContract.set(row.employment_contract_id, window)
    const existing = byPerson.get(row.person_id)
    if (existing) existing.push(window)
    else byPerson.set(row.person_id, [window])
  }
  return { byContract, byPerson }
}

/**
 * The per-contract decision, over rows already loaded — the pure half, so the cascade is
 * testable without a database and readable without a `for` loop.
 */
function decide(
  day: RosterDay | undefined,
  window: ResolvedWindow | undefined,
  candidateWindows: readonly ResolvedWindow[],
): SuggestedSegmentsForDay {
  // 1. No roster day at all: `source = 'none'` with a NULL `day_kind` is the honest
  //    «this man has no roster on this date» (roster-day.ts:37-41), and it is NOT a rest day.
  if (day === undefined) return REFUSE('not_rostered')
  if (day.day_kind === null) return REFUSE('not_rostered')

  // 2. The day_kind gate, BEFORE the window (finding 3: 277/277 public holidays resolve a
  //    window, so the window cannot be the gate).
  if (day.day_kind === 'rest') return REFUSE('rest_day')
  if (day.day_kind === 'public_holiday') return REFUSE('public_holiday')
  //    `DAY_KINDS` is a closed three (`pattern.ts:40`), but `rostering_day.day_kind` is a
  //    TEXT column with no CHECK (`0299:41-48`) and the Arabic day-kind map already knows two
  //    values the closed type does not carry (إجازة معتمدة, غياب) — so a fourth day kind can
  //    arrive as DATA without a compile error anywhere. It is refused as `not_rostered`
  //    rather than falling through to the window checks, because an unknown day kind must
  //    never be the thing that decides a pair of clock times.
  if (day.day_kind !== 'work') return REFUSE('not_rostered')

  // 3. THIS PERSON'S OWN contracts must agree, or there is no single answer to give.
  //    `windows_disagree` is a statement about a PERSON, never about a department: two
  //    colleagues on different shifts is the ordinary case, and refusing every row in a
  //    `Ctrl+D` fill because the department contains more than one shift would leave the
  //    whole screen empty.
  //
  //    THE FILTER IS HERE, NOT ONLY IN THE CALLER. An earlier version indexed the loader by
  //    `person_id` and trusted the caller to pass the right list; the mistake this fixes was
  //    made once and a caller that got it wrong would make it again. Filtering on the
  //    window's own `person_id` — the column that is right there on the row — makes a
  //    colleague's window unfalsifiable here, whatever the caller passes. An empty
  //    candidate list is not a disagreement: a man with one contract has nothing to
  //    disagree with.
  const personWindows = candidateWindows.filter(
    (w) => w.person_id === (window?.person_id ?? w.person_id),
  )
  const distinct = new Set(personWindows.map((w) => `${w.window_start}-${w.window_end}`))
  if (distinct.size > 1) return REFUSE('windows_disagree')

  // 4. A work day and no window: the shift type is null (there are no clocks at all) or the
  //    day came from a layer that names no window. Distinguishable, and both named.
  if (window === undefined) {
    return day.boundary_split ? REFUSE('no_window_resolved') : REFUSE('work_day_no_shift_type')
  }

  // 5. The boundary half, when the shift was split between crews — and ONLY when the day's
  //    own source is the pattern row. `boundary_role` lives on `pattern_day`, so it describes
  //    a SEGMENT day. An override, a transition day or a coverage exception is a different
  //    layer entirely: its window is the override's, and a stale `pattern_day` row for the
  //    same date would otherwise be read as that day's role and silently halve a window the
  //    override owns whole. A split day with no role is then the refusal, not a guess.
  const isPatternDay = day.source === 'segment'
  const finalWindow = day.boundary_split
    ? isPatternDay
      ? resolveBoundaryWindow(window)
      : ({ noWindow: true } as const)
    : { window }

  // 6. THE LENGTH GATE, on the FINAL window (finding 1). This is the check that makes the
  //    whole function safe: it refuses a window that disagrees with the roster rather than
  //    suggesting hours nobody rostered. The `noWindow` case above is a DIFFERENT refusal
  //    and is answered first, so «no window to suggest» is never reported as «a window that
  //    disagrees».
  if ('noWindow' in finalWindow) return REFUSE('no_window_resolved')
  if (windowSeconds({ start: finalWindow.window.window_start, end: finalWindow.window.window_end }) !== day.roster_seconds) {
    return REFUSE('window_length_mismatch')
  }

  // 7. Compose with the ONE Amman composer (PD-272). `composeFromTo` already treats
  //    `out <= in` as «the next day», which is what makes a 24 h coverage window
  //    (06:00 → 06:00) ONE segment ending the next morning and not a zero-length one.
  const composed = composeFromTo(day.date, finalWindow.window.window_start, finalWindow.window.window_end)
  return OFFER(composed.inAt, composed.outAt)
}

/**
 * SUGGESTED SEGMENTS FOR EVERY CONTRACT OF ONE DATE — the endpoint's `Ctrl+D` shape.
 *
 * Batched on both sides, because both SQL functions are: `rosterDays` takes contract ids and
 * `rostering_shift_windows` takes person ids, and a caller that passed the contracts to the
 * second one would get every window of every one of a department's contracts back.
 */
export async function suggestedSegmentsForDate(
  contracts: readonly { employment_contract_id: string; person_id: string }[],
  date: string,
): Promise<Map<string, SuggestedSegmentsForDay>> {
  const answers = new Map<string, SuggestedSegmentsForDay>()
  if (contracts.length === 0) return answers

  const contractIds = contracts.map((c) => c.employment_contract_id)
  const personIds = [...new Set(contracts.map((c) => c.person_id))]
  const [days, windows] = await Promise.all([
    rosterDays(contractIds, date, date, 'payroll'),
    loadWindows(personIds, date),
  ])
  const dayByContract = new Map(days.map((d) => [d.employment_contract_id, d]))

  for (const contract of contracts) {
    const day = dayByContract.get(contract.employment_contract_id)
    const window = windows.byContract.get(contract.employment_contract_id)
    // THIS man's windows across his own contracts, and nothing else's. The index is built by
    // `person_id` inside the loader from every row `rostering_shift_windows` returned, which
    // is every contract those people hold — including contracts the caller did not name, so
    // a second contract of his is seen even when the request asked about the first.
    const personWindows = windows.byPerson.get(contract.person_id) ?? []
    answers.set(contract.employment_contract_id, decide(day, window, personWindows))
  }
  return answers
}

export { decide as decideSuggestedSegments }
