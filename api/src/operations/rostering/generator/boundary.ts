import { boundarySplit } from '@tajwal/contracts'
import type { BoundaryRole, DayKind } from '@tajwal/contracts'

/**
 * The boundary-day arithmetic (FR-ROS-3a, PD-69, PD-73) — the one piece of this generator
 * that decides whether a day is whole, split in two, or nothing at all.
 *
 * USES `boundarySplit()` (packages/contracts/src/rostering/shift-type.ts) rather than
 * re-deriving the split here: R-1 renders the same arithmetic live as the user types a
 * handover, and two copies of it is two places for the rule to drift.
 *
 * IT DID NOT, FOR ONE REVISION, AND THAT IS WORTH RECORDING. This lane's first version
 * composed `offsetSeconds()` by hand because `boundarySplit()` collapsed a handover on
 * EITHER window edge to «the incoming crew takes the whole shift» — right at the window's
 * own start, backwards at its own end, where nobody arrives inside the window and the day
 * belongs to the crew already working it. The lane reported it instead of editing the test
 * that caught it, the orchestrator fixed the contract (PD-92), and the duplication came
 * back out. The contracts test could not see the defect on its own because it asserted
 * only `outgoing + incoming = nominal`, and both answers preserve the total — it now
 * asserts the attribution at both edges as well.
 *
 * PD-73 is the shape spec §2.1's pseudocode gets wrong regardless of which of the two
 * functions supplies the split: a work block of N days contributes `incoming` on its
 * ENTRY day, `nominal` on the N−1 interior days, and `outgoing` on the day AFTER the block
 * ends — the first day of the segment that follows it, whichever segment that is.
 * `outgoing + incoming = nominal` is the closure that makes a block worth seven shifts
 * from either end of it.
 */

export type ShiftWindow = {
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

/** `{outgoing, incoming}` in seconds — the contract's own arithmetic, named locally. */
function rawSplit(shift: ShiftWindow): { outgoing: number; incoming: number; splits: boolean } {
  const split = boundarySplit(shift)
  return { outgoing: split.outgoing_seconds, incoming: split.incoming_seconds, splits: split.splits }
}

/**
 * The FIRST day of a work block — the crew arriving. `null` when nothing is left for the
 * arriving crew to book (a handover on the window's own end): `pattern_day_rest_is_empty`
 * (migration 0200) refuses a `work` row with `0` seconds, so this day falls through to
 * whatever its own slot says instead (plain rest, in the ordinary two-segment cycle).
 */
export function entryDay(shift: ShiftWindow): BoundaryDayShape | null {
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
export function interiorDay(shift: ShiftWindow): BoundaryDayShape {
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
export function exitDay(shift: ShiftWindow): BoundaryDayShape | null {
  const { outgoing, splits } = rawSplit(shift)
  if (outgoing <= 0) return null
  return {
    seconds: outgoing,
    day_kind: 'work',
    boundary_split: splits,
    boundary_role: splits ? 'outgoing' : null,
  }
}
