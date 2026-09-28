import { toBusinessDate } from '../../../platform/time.js'
import type { PairingRule } from '../index.js'
import { windowSeconds, withinRosterWindow, type RosterShiftWindow } from './roster-window.js'
import type { StreamPunch } from './streams.js'

/** One shift the machine formed. `displaced` are the pending check-ins this shift's
 *  check-out passed over — either because it closed the OLDEST plausible candidate (leaving
 *  every strictly-earlier one behind) or because every candidate was too old and it closed
 *  the oldest of them anyway (leaving the rest). Either way they are queued as `stray_in`. */
export type FormedShift = {
  inPunch: StreamPunch
  outPunch: StreamPunch
  /** Exact, from the two instants — no rounding at station B (spec.md §2.1). */
  durationSeconds: number
  /** BR-5: the Amman day of the IN punch. */
  entryDate: string
  /** The chosen span exceeds `grace_policy.max_span_hours` — flagged, never auto-closed.
   *  Decided on the span's own duration, independently of `windowHours` (the candidate
   *  SEARCH window, a different `grace_policy` parameter — see `runPairingMachine`). */
  over20h: boolean
  /** The pair exists only because the roster's expected shift window vouched for a punch
   *  the cleaning station discarded (or admitted one back into `pending`): persisted as
   *  `pairing_method = 'roster_window'`, `confidence = 'roster_assisted'` (§2.6, PD-177).
   *  Ordinary pairs stay `state_machine`/`machine`. */
  rosterAssisted: boolean
  displaced: StreamPunch[]
}

export type MachineResult = {
  shifts: FormedShift[]
  /** Left pending at the end of the stream — never closed at all. May carry a
   *  roster-rescued (still `discarded_noise`) punch; the caller reports residue by
   *  `cleaningState`, so such a punch is not queued as `unpaired_punch` beside cleaning's
   *  noise verdict. */
  orphanIn: StreamPunch[]
  /** A check-out with nothing pending. */
  orphanOut: StreamPunch[]
  /** A check-in displaced mid-stream by a later check-out closing an older one. There is no
   *  `stray_in` queue kind (spec.md:295's own drift) — these are raised as `unpaired_punch`,
   *  same as `orphanIn`. May carry roster-rescued `discarded_noise` punches for the same
   *  reason as `orphanIn`. */
  strayIn: StreamPunch[]
  /** `rule = 'naive'` ONLY: check-ins the one-slot machine overwrote mid-stream — residue,
   *  but never a `stray_in` shape (PD-134: the one-slot machine has no concept of a stray,
   *  so these are never folded into `strayIn`). Always empty under `oldest_plausible`, where
   *  every candidate is tracked in `pending` instead of being silently overwritten. */
  overwrittenIn: StreamPunch[]
}

/** The roster's expected shift window for one (person, entry date), or `null` when no
 *  `pattern_day` covers it — see `rosterShiftWindowsFor` (roster-window.ts). */
export type RosterWindowLookup = (personId: string, entryDate: string) => RosterShiftWindow | null

/**
 * How far past its own EFFECTIVE roster window a shift may run before it is flagged, when
 * that window is longer than `grace_policy.max_span_hours` (0745's 24-hour coverage day).
 * Two hours: a late handover at the end of a double shift, not a second shift.
 */
export const ROSTER_WINDOW_OVERRUN_MS = 2 * 60 * 60 * 1000

/** A pending check-in. `rescued` marks a punch cleaning discarded as noise that the roster
 *  window readmitted as a NEW SHIFT's start (§2.6): it pairs only when no kept check-in is
 *  plausible, and a pair it joins is `roster_assisted`. */
type PendingIn = { punch: StreamPunch; rescued: boolean }

/**
 * A PURE transcription of spec.md §2.6's rewritten pseudocode (PD-134): the oldest pending
 * check-in within `windowHours` closes first; never a single overwritten slot.
 *
 * `rule = 'naive'` is the one-slot machine PD-134 deleted from the normative pseudocode: a
 * new check-in OVERWRITES whatever was pending, so `pending` never holds more than one
 * element and the "oldest of several candidates" question never arises. The SAME loop
 * handles both rules because — with at most one candidate — the general form degenerates to
 * exactly the one-slot behaviour.
 *
 * TWO CLARIFICATIONS spec.md's own block does not spell out (both load-bearing on the July
 * corpus): `ok` is `0 <= gap <= windowHours`, so a ZERO-SECOND gap is a candidate (excluding
 * it turns an over-20h flag into an orphan for أيمن دويرج's own tied punches); and the
 * displaced list for the "every candidate too old" branch is `pending` minus its own oldest
 * member, never the empty set.
 *
 * §2.6's `roster_window` half (PD-177, P3-T25) — active only when the caller passes
 * `roster`, and only under `oldest_plausible`. Punch State alone is untrustworthy
 * (analysis §7.2 inference 2): the corpus's discarded noise pairs sit, again and again,
 * exactly at the open shift's expected end — the employee punched OUT at 18:04, the device
 * recorded IN, he corrected it at 18:07, and the 5-minute rule discarded both. Over kept
 * punches alone that day is unpairable. So a `discarded_noise` punch is not invisible here:
 *
 *   · a discarded check-IN arriving while a check-in is pending is held undecided until its
 *     companion check-OUT arrives (a noise pair's two events are adjacent). The pending-in
 *     the pair concerns is the candidate that OUT would close under oldest_plausible —
 *     first pending-in within `windowHours`, else the oldest — never the newest merely for
 *     being newest. THAT candidate's expected shift window (`pattern_assignment` →
 *     `pattern_day` → `shift_type`, phase 2's data) then disambiguates the held same-state
 *     punch: INSIDE the window it is a duplicate — the shift is still open and the punch
 *     changes nothing. PAST it, it is a new shift: once the open shift closes, the punch
 *     joins `pending` (marked `rescued`), because the open shift's window has ended and
 *     this is the next one starting.
 *   · the discarded check-OUT closes that chosen pending-in — a real in→out pair of real
 *     punches, `roster_assisted`, flagged like any other when the span exceeds
 *     `maxSpanHours`. Without the roster's verdict the pair is noise and stays noise: no
 *     window, no rescue. And even WITH a window, no rescue happens while a KEPT check-out
 *     can still close the chosen shift inside the plausible window (PD-284: a noise pair
 *     inside a night shift whose real out is still coming is garbage, not an exit) — the
 *     roster disambiguates only what the state machine alone would otherwise lose.
 *
 * A `rescued` pending-in yields to any KEPT candidate closing the same check-out (kept
 * evidence outranks a discarded punch the roster readmitted), and pairs only when no kept
 * candidate is plausible. Nothing else changes: exact instants, the Amman entry day, the
 * 20 h search window and the over-20h flag all mean exactly what they meant.
 */
export function runPairingMachine(
  stream: readonly StreamPunch[],
  rule: PairingRule,
  windowHours: number,
  /**
   * §2.5's OWN span ceiling (`grace_policy.max_span_hours`) — independent of `windowHours`
   * (`grace_policy.pairing_window_hours`, how far back the pairer looks for a candidate).
   * They are two different knobs with two different jobs and are equal only by coincidence
   * at their shared 20/20 default; `over20h` is decided on the CHOSEN shift's actual
   * duration against this ceiling, never on whether the window search came up empty, so the
   * two can be tuned apart without silently flagging the wrong spans (or none at all).
   * Defaults to `windowHours` so a caller that has not been updated keeps today's coincident
   * behaviour rather than failing to compile.
   */
  maxSpanHours: number = windowHours,
  /**
   * §2.6's roster disambiguation, or absent. Callers that never cleaned the batch (every
   * punch is `kept`) or that hold no roster cover pass nothing and get the plain state
   * machine, byte for byte — `naive` never takes it at all (PD-168's computation-only
   * baseline).
   */
  roster?: RosterWindowLookup,
): MachineResult {
  const shifts: FormedShift[] = []
  const orphanOut: StreamPunch[] = []
  const strayIn: StreamPunch[] = []
  const overwrittenIn: StreamPunch[] = []
  let pending: PendingIn[] = []
  let rescueIn: StreamPunch | null = null
  const windowMs = windowHours * 60 * 60 * 1000
  const maxSpanMs = maxSpanHours * 60 * 60 * 1000

  // PD-284's gate for the roster rescue, precomputed once: the kept check-out instants of
  // this stream, ascending (the stream is time-ordered). A discarded noise pair may close
  // the open shift only when NO kept check-out still can — when a real exit is on its way
  // inside the plausible window, the pair is mid-shift garbage and stays noise (CASE 5 of
  // ingestion-pipeline-end-to-end: the night shift's real out arrives at 07:00, so the
  // 02:00/02:00:30 pair is never rescued). A pending-in still open when the pair arrives was
  // by construction never closed by an earlier kept out, so the first kept out after its
  // own instant is the only candidate that can still close it.
  const keptOutAtMs: number[] = []
  if (roster && rule === 'oldest_plausible') {
    for (const punch of stream) {
      if (punch.punchState === 'check_out' && punch.cleaningState === 'kept') {
        keptOutAtMs.push(new Date(punch.punchedAt).getTime())
      }
    }
  }
  const firstKeptOutAfter = (atMs: number): number | undefined => {
    let lo = 0
    let hi = keptOutAtMs.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (keptOutAtMs[mid]! <= atMs) lo = mid + 1
      else hi = mid
    }
    return keptOutAtMs[lo]
  }

  // 0745: the span ceiling for ONE shift. `maxSpanHours` is the policy's answer for an
  // ordinary shift; a day whose EFFECTIVE roster window is itself longer (an approved 24-hour
  // coverage exception) is judged against that window plus `ROSTER_WINDOW_OVERRUN_MS`, so the
  // shift the approver asked for is not flagged as an implausible span. Only ever widens:
  // every window shorter than the policy ceiling leaves the ceiling exactly as it was.
  const spanCeilingMs = (personId: string | null | undefined, entryDate: string): number => {
    if (!roster || !personId) return maxSpanMs
    const window = roster(personId, entryDate)
    if (!window) return maxSpanMs
    const windowMs = windowSeconds(window) * 1000
    return windowMs > maxSpanMs ? windowMs + ROSTER_WINDOW_OVERRUN_MS : maxSpanMs
  }

  const closeShift = (chosen: PendingIn, outPunch: StreamPunch, displaced: PendingIn[]): void => {
    const entryDate = toBusinessDate(new Date(chosen.punch.punchedAt))
    const outAtMs = new Date(outPunch.punchedAt).getTime()
    const chosenAtMs = new Date(chosen.punch.punchedAt).getTime()
    const durationSeconds = Math.round((outAtMs - chosenAtMs) / 1000)
    const over20h = outAtMs - chosenAtMs > spanCeilingMs(chosen.punch.personId, entryDate)
    shifts.push({
      inPunch: chosen.punch,
      outPunch,
      durationSeconds,
      entryDate,
      over20h,
      rosterAssisted: chosen.rescued || outPunch.cleaningState === 'discarded_noise',
      displaced: displaced.map((candidate) => candidate.punch),
    })
    strayIn.push(...displaced.map((candidate) => candidate.punch))
  }

  // §2.6's candidate rule, shared by EVERY check-out this machine closes — kept or
  // roster-rescued alike: the first pending check-in whose non-negative gap is within
  // `windowHours`, or the oldest pending one when every candidate is too old. Kept evidence
  // outranks a roster-rescued punch inside the plausible set (§2.6's confidence ordering —
  // 'machine' before 'roster_assisted'). A roster assist never re-points the candidate to a
  // NEWER pending-in merely because it is newest: that would contradict oldest_plausible
  // (PD-134) on exactly the multi-pending shape the rule exists for.
  const chooseCandidate = (candidates: PendingIn[], outAtMs: number): PendingIn => {
    const ok = candidates.filter((candidate) => {
      const gapMs = outAtMs - new Date(candidate.punch.punchedAt).getTime()
      return gapMs >= 0 && gapMs <= windowMs
    })
    if (ok.length === 0) return candidates[0]!
    const okKept = ok.filter((candidate) => !candidate.rescued)
    return (okKept.length > 0 ? okKept : ok)[0]!
  }

  for (const punch of stream) {
    if (punch.cleaningState === 'discarded_noise') {
      // A discarded punch is invisible to the plain machine — and to `naive` always.
      if (rule !== 'oldest_plausible' || !roster) continue
      if (punch.punchState === 'check_in') {
        // Held UNDECIDED until its companion check-out arrives (a noise pair's two events
        // are adjacent in the stream): which pending-in the pair concerns is whichever
        // candidate that OUT would close under oldest_plausible, and that is only decidable
        // at the out's own instant — never "the newest pending", which would silently
        // re-point the assist away from PD-134's rule.
        if (pending.length === 0) {
          // Nobody's shift is open — a lone noise pair is noise (TEJ465's shape), and the
          // check-out that follows must not pair with anything either.
          rescueIn = null
          continue
        }
        rescueIn = punch
        continue
      }
      // A discarded check-out with no held discarded check-in in flight (or no open shift)
      // is noise, standing exactly as cleaning wrote it.
      if (rescueIn === null || pending.length === 0) {
        rescueIn = null
        continue
      }
      const heldIn = rescueIn
      rescueIn = null
      const chosen = chooseCandidate(pending, new Date(punch.punchedAt).getTime())
      const entryDate = toBusinessDate(new Date(chosen.punch.punchedAt))
      const window = chosen.punch.personId ? roster(chosen.punch.personId, entryDate) : null
      if (!window) continue // no roster verdict for the chosen shift — the noise stands
      // PD-284: and the roster is consulted only when the state machine has no kept exit
      // left for that shift inside its own plausible window.
      const chosenAtMs = new Date(chosen.punch.punchedAt).getTime()
      const nextKeptOut = firstKeptOutAfter(chosenAtMs)
      if (nextKeptOut !== undefined && nextKeptOut <= chosenAtMs + windowMs) continue
      // §2.6: the chosen pending-in's expected window decides whether the held same-state
      // punch is a duplicate of the open shift or the next shift starting.
      const newShift = !withinRosterWindow(heldIn.punchedAt, entryDate, window)
      const displaced = pending.filter((candidate) => candidate !== chosen)
      closeShift(chosen, punch, displaced)
      pending = newShift ? [{ punch: heldIn, rescued: true }] : []
      continue
    }

    // Any kept punch dissolves a rescue whose companion out never arrived; a punch the
    // window already admitted as a new shift stays pending — that judgment stands.
    rescueIn = null

    if (punch.punchState === 'check_in') {
      if (rule === 'naive' && pending.length > 0) {
        // The one-slot machine: the new check-in overwrites whatever was pending. Under
        // `naive` this residue is never PERSISTED (PD-168 — the rule writes nothing at
        // all), but it is still real residue for the SUMMARY: `pending` held a check-in
        // that never became a shift and never will, exactly like `orphanIn`/`strayIn` are
        // for `oldest_plausible`. It is kept in its own bucket rather than folded into
        // `strayIn`, because PD-134 is explicit that the one-slot machine has no concept
        // of a stray — `strayIn` stays empty under `naive` by construction (below).
        overwrittenIn.push(...pending.map((candidate) => candidate.punch))
        pending = []
      }
      pending.push({ punch, rescued: false })
      continue
    }

    // check_out
    if (pending.length === 0) {
      orphanOut.push(punch)
      continue
    }

    const chosen = chooseCandidate(pending, new Date(punch.punchedAt).getTime())
    const displaced = pending.filter((candidate) => candidate !== chosen)
    closeShift(chosen, punch, displaced)
    pending = []
  }

  return {
    shifts,
    orphanIn: pending.map((candidate) => candidate.punch),
    orphanOut,
    strayIn,
    overwrittenIn,
  }
}
