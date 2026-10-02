import { toBusinessDate } from '../../../platform/time.js'
import { withinRosterWindowWidened, type RosterShiftWindow } from '../cleaning/roster-window.js'

/**
 * `segments/shift-grouping.ts` — PD-673 R1 / study §16's ONE shift-grouping rule: the single
 * deterministic function that decides which roster day a segment belongs to.
 *
 * ## Why one function
 * A day's `entry_date` is not a detail of any one write path. Pairing forms device segments,
 * T-6 repairs and replaces a pair, manual capture types a shift — and §16 is explicit that
 * the rule is applied «in one function used by pairing, T-6 and manual capture». Two
 * implementations would let a typed segment and a device segment for the same night land on
 * different days, which is exactly the split-day defect the rule exists to remove. The
 * function is pure and takes its roster as a lookup, so pairing (which batch-loads windows
 * once) and any later caller resolve windows their own way and still get identical answers.
 *
 * ## The rule, in order
 * 1. **A roster window claims the check-in.** The segment belongs to roster day D when its IN
 *    falls inside D's shift window widened by `grace_policy.shift_grouping_tolerance`
 *    (default 2 h). This is what puts `22:00–02:00 + 03:00–06:00` on ONE entry date: the
 *    03:00 check-in is an hour past the 22:00 day's window and the window owns it.
 * 2. **Otherwise the previous segment's day**, when the check-in lands within
 *    `grace_policy.split_break_max` (default 4 h) of that segment's OUT. This carries a
 *    second, roster-less segment — a long break on a 12-hour day — onto the day the first
 *    one opened, instead of starting a fresh day at the break.
 * 3. **Otherwise the segment's own Amman IN date** — BR-5's «date of the first entry punch»,
 *    which R1 keeps for the first segment of a shift and for everyone the roster knows
 *    nothing about.
 *
 * ## Determinism under ambiguity
 * Rule 1 can match more than one candidate day (a 24-hour coverage day widened by the
 * tolerance reaches into the next day). Candidates are tried in a FIXED order — the IN's own
 * Amman date, then the day before — so the answer never depends on map or row order, and the
 * same input always yields the same `entry_date` on every re-import. The day-before candidate
 * is what lets a window that runs past midnight own the small hours after it.
 */

const HOUR_MS = 60 * 60 * 1000

/** The two `grace_policy` tolerances the rule reads, resolved per batch by
 *  `resolveCleaningParameters`. */
export type ShiftGroupingParameters = {
  /** `grace_policy.shift_grouping_tolerance` — hours the window widens on each end. */
  shiftGroupingToleranceHours: number
  /** `grace_policy.split_break_max` — hours after the previous OUT that still joins its day. */
  splitBreakMaxHours: number
}

/** The template's own defaults (`grace_policy.ts`) — the fallback when no rule set resolves,
 *  so a caller that never read the policy still gets the documented behaviour rather than a
 *  different one. */
export const DEFAULT_SHIFT_GROUPING_PARAMETERS: ShiftGroupingParameters = {
  shiftGroupingToleranceHours: 2,
  splitBreakMaxHours: 4,
}

/** The roster lookup shape `groupSegmentEntryDate` reads. Structurally
 *  `RosterWindowLookup` from `cleaning/state-machine.ts`, declared here so this module stays
 *  a leaf: the machine imports this rule, so importing the machine back would close a cycle. */
export type ShiftGroupingWindowLookup = (personId: string, entryDate: string) => RosterShiftWindow | null

/** The segment immediately before this one on the same stream — the «previous segment» of
 *  rule 2. `entryDate` is the day that segment was already assigned. */
export type PreviousSegment = { entryDate: string; outAt: string }

/** Which clause decided the answer — carried so callers (and a queue item's evidence) can say
 *  WHY a segment sits on a day, rather than leaving the date unexplained. */
export type ShiftGroupingBasis = 'roster_window' | 'previous_segment' | 'own_in_date'

export type ShiftGrouping = {
  entryDate: string
  basis: ShiftGroupingBasis
  /** The roster day that claimed the check-in, or `null` under rules 2 and 3. */
  rosterDate: string | null
}

/** The Amman date one day before `date` (yyyy-MM-dd) — pure date arithmetic. */
function previousBusinessDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10)
}

/**
 * The one entry-date rule. `inAt` is the segment's check-in instant (ISO), `personId` its
 * resolved owner, `windows` the roster lookup (absent → rule 1 never fires, and the segment
 * falls to rule 2 or 3), `previous` the segment before it on the same stream.
 */
export function groupSegmentEntryDate(input: {
  inAt: string
  personId?: string | null
  windows?: ShiftGroupingWindowLookup | null
  previous?: PreviousSegment | null
  parameters?: ShiftGroupingParameters
}): ShiftGrouping {
  const parameters = input.parameters ?? DEFAULT_SHIFT_GROUPING_PARAMETERS
  const inAtMs = new Date(input.inAt).getTime()
  const ownDate = toBusinessDate(new Date(inAtMs))

  // Rule 1 — a roster window, widened by the tolerance, holds the check-in. The IN's own date
  // first, then the day before (a window running past midnight owns the hours after it).
  if (input.windows && input.personId) {
    for (const candidate of [ownDate, previousBusinessDate(ownDate)]) {
      const window = input.windows(input.personId, candidate)
      if (!window) continue
      if (withinRosterWindowWidened(input.inAt, candidate, window, parameters.shiftGroupingToleranceHours)) {
        return { entryDate: candidate, basis: 'roster_window', rosterDate: candidate }
      }
    }
  }

  // Rule 2 — no window claimed it, but it is close enough behind the previous segment's exit
  // to be that shift's second half rather than a new day. A non-negative gap only: a segment
  // that starts BEFORE the previous one ended is not "within" its break, and §16's own
  // non-overlap law (R1) is what settles that shape elsewhere.
  //
  // TWO BOUNDS, both of them found against the July corpus rather than reasoned out in the
  // abstract — together they are the difference between §16's rule and a rule that silently
  // rewrites the customer's own workbook.
  //
  // **(1) THE BREAK MUST CROSS A MIDNIGHT.** The clause exists so the tail of a shift that
  // runs past midnight — a 20:00 → 23:00 followed by 01:00 → 05:00 — lands on the day the
  // first half opened. What it must NOT do is fire on an ordinary same-day handover, and that
  // is what a bare gap test does: an employee whose night ended at 05:58 and who clocks in
  // again at 06:12 has a gap of FOURTEEN MINUTES, which passes any `split_break_max` ever
  // chosen. Joining that check-in to the previous segment's day silently moves the whole day's
  // work onto yesterday. In the corpus this alone moved 30 segments across 16 people — e.g.
  // `06:12→18:01` + `18:05→06:14` on 2026-07-02, a day the customer's own sheet records on
  // 07-02, landed wholly on 07-01. So the previous exit must fall on the day BEFORE the check-
  // in: only then is this check-in the tail of a shift that started yesterday.
  //
  // **(2) THE PREVIOUS DAY IS A CEILING, NOT A RATCHET.** Rule 2 reads the previous segment's
  // ASSIGNED day, so unbounded it chains — a worker whose shifts each start within
  // `split_break_max` of the last exit drags the date back one day per segment, and four
  // consecutive 22-hour loops all landed on one `entry_date`, a day carrying 90 hours. The
  // corpus's continuous-loop individual did exactly that. A previous day further back than
  // one is a different day's work, not a longer break.
  //
  // NOTE WHAT SURVIVES: the night shift §16 was written for (`22:00–02:00 + 03:00–06:00`) is
  // claimed by rule 1, not by this one — the roster window widened by the tolerance owns the
  // 03:00 check-in. A no-roster night split falls to the check-in's own date, which is what
  // the customer's workbook records too.
  const previous = input.previous
  if (previous) {
    const gapMs = inAtMs - new Date(previous.outAt).getTime()
    const withinBreak = gapMs >= 0 && gapMs <= parameters.splitBreakMaxHours * HOUR_MS
    const crossesMidnight = toBusinessDate(new Date(previous.outAt)) === previousBusinessDate(ownDate)
    const notRatcheted = previous.entryDate === ownDate || previous.entryDate === previousBusinessDate(ownDate)
    if (withinBreak && crossesMidnight && notRatcheted) {
      return { entryDate: previous.entryDate, basis: 'previous_segment', rosterDate: null }
    }
  }

  // Rule 3 — the segment's own Amman date: BR-5's «date of the first entry punch».
  return { entryDate: ownDate, basis: 'own_in_date', rosterDate: null }
}
