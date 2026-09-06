import { toBusinessDate } from '../../../platform/time.js'
import type { PairingRule } from '../index.js'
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
  displaced: StreamPunch[]
}

export type MachineResult = {
  shifts: FormedShift[]
  /** Left pending at the end of the stream — never closed at all. */
  orphanIn: StreamPunch[]
  /** A check-out with nothing pending. */
  orphanOut: StreamPunch[]
  /** A check-in displaced mid-stream by a later check-out closing an older one. There is no
   *  `stray_in` queue kind (spec.md:295's own drift) — these are raised as `unpaired_punch`,
   *  same as `orphanIn`. */
  strayIn: StreamPunch[]
  /** `rule = 'naive'` ONLY: check-ins the one-slot machine overwrote mid-stream — residue,
   *  but never a `stray_in` shape (PD-134: the one-slot machine has no concept of a stray,
   *  so these are never folded into `strayIn`). Always empty under `oldest_plausible`, where
   *  every candidate is tracked in `pending` instead of being silently overwritten. */
  overwrittenIn: StreamPunch[]
}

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
): MachineResult {
  const shifts: FormedShift[] = []
  const orphanOut: StreamPunch[] = []
  const strayIn: StreamPunch[] = []
  const overwrittenIn: StreamPunch[] = []
  let pending: StreamPunch[] = []
  const windowMs = windowHours * 60 * 60 * 1000
  const maxSpanMs = maxSpanHours * 60 * 60 * 1000

  for (const punch of stream) {
    if (punch.punchState === 'check_in') {
      if (rule === 'naive' && pending.length > 0) {
        // The one-slot machine: the new check-in overwrites whatever was pending. Under
        // `naive` this residue is never PERSISTED (PD-168 — the rule writes nothing at
        // all), but it is still real residue for the SUMMARY: `pending` held a check-in
        // that never became a shift and never will, exactly like `orphanIn`/`strayIn` are
        // for `oldest_plausible`. It is kept in its own bucket rather than folded into
        // `strayIn`, because PD-134 is explicit that the one-slot machine has no concept
        // of a stray — `strayIn` stays empty under `naive` by construction (below).
        overwrittenIn.push(...pending)
        pending = []
      }
      pending.push(punch)
      continue
    }

    // check_out
    if (pending.length === 0) {
      orphanOut.push(punch)
      continue
    }

    const outAtMs = new Date(punch.punchedAt).getTime()
    const ok = pending.filter((candidate) => {
      const gapMs = outAtMs - new Date(candidate.punchedAt).getTime()
      return gapMs >= 0 && gapMs <= windowMs
    })

    let chosen: StreamPunch
    let displaced: StreamPunch[]
    if (ok.length === 0) {
      chosen = pending[0]!
      displaced = pending.slice(1)
    } else {
      chosen = ok[0]!
      displaced = pending.filter((candidate) => candidate !== chosen)
    }

    const entryDate = toBusinessDate(new Date(chosen.punchedAt))
    const chosenAtMs = new Date(chosen.punchedAt).getTime()
    const durationSeconds = Math.round((outAtMs - chosenAtMs) / 1000)
    const over20h = outAtMs - chosenAtMs > maxSpanMs
    shifts.push({ inPunch: chosen, outPunch: punch, durationSeconds, entryDate, over20h, displaced })
    strayIn.push(...displaced)
    pending = []
  }

  return { shifts, orphanIn: [...pending], orphanOut, strayIn, overwrittenIn }
}
