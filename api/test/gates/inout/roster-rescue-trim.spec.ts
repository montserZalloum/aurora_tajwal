import { describe, expect, it } from 'vitest'
import { runPairingMachine, type RosterWindowLookup } from '../../../src/operations/attendance/cleaning/state-machine.js'
import type { StreamPunch } from '../../../src/operations/attendance/cleaning/streams.js'
import type { RosterShiftWindow } from '../../../src/operations/attendance/cleaning/roster-window.js'

/**
 * `gates/inout/roster-rescue-trim.spec.ts` — PD-673 §15's roster-rescue overlap, trimmed
 * before attribution.
 *
 * ## The shape, exactly as the study reproduces it
 * `[06:00,18:07)` + `[18:04,06:00)` — two device pairs of one person overlapping by three
 * minutes, produced by a single 24-hour cover and a mis-punched exit. The employee checked in
 * at 06:00, the 5-minute noise rule discarded a 18:04 check-in / 18:07 check-out pair (a
 * re-punch), and §2.6's roster rescue then readmitted them: the 18:07 check-out closes the
 * 06:00 shift, and the 18:04 check-in is judged to be the NEXT shift starting (it is past the
 * day's window), which the real 06:00 check-out closes next morning.
 *
 * ## Why it must be trimmed HERE
 * §15.5 requires the exclusion constraint to never see an overlap, and the plan says pairing
 * must «trim or merge such pairs before attribution, or the second one is held». Left to the
 * write path, the second pair would be stored HELD and open a critical `segment_conflict` for
 * a worker who simply re-punched at 18:07 — three minutes of a 24-hour cover, escalated to a
 * halted payslip. The defect is a pairing artefact, so pairing is where it is removed.
 *
 * ## Trim, not merge
 * The earlier segment ends at the later segment's check-in. The 18:07 check-out PUNCH is
 * untouched and remains the earlier pair's `out_event` (R2: a punch's instant is immutable;
 * only the segment's reading of it moves), and the later segment is unchanged. Trimming can
 * only ever REMOVE time, so it can never invent a payable hour — merging would have invented
 * a 24-hour segment and dropped two real punches from the record.
 *
 * Pure, like `shift-grouping.spec.ts`: the defect is a stream shape, so the machine is driven
 * directly and the exact intervals are asserted.
 */

const DAY = '2026-07-08'
const NEXT_DAY = '2026-07-09'

function at(date: string, clock: string): string {
  return `${date}T${clock}:00+03:00`
}

function punch(
  id: string,
  date: string,
  clock: string,
  punchState: 'check_in' | 'check_out',
  cleaningState: StreamPunch['cleaningState'] = 'kept',
): StreamPunch {
  return {
    id,
    punchedAt: at(date, clock),
    punchState,
    personId: 'p1',
    rawBadge: '9011',
    deviceSerial: 'WSA-WIT-DEV-01',
    sourceRowNo: null,
    cleaningState,
  }
}

const DAY_WINDOW: RosterShiftWindow = {
  windowStart: '06:00:00',
  windowEnd: '18:00:00',
  crossesMidnight: false,
}

const roster: RosterWindowLookup = (_personId, entryDate) => (entryDate === DAY ? DAY_WINDOW : null)

describe('PD-673 §15 · the roster rescue cannot leave two overlapping device pairs', () => {
  it('trims [06:00,18:07) to [06:00,18:04) beside [18:04,06:00)', () => {
    const result = runPairingMachine(
      [
        punch('in-0600', DAY, '06:00', 'check_in'),
        // The mis-punched pair cleaning discarded as noise, in the order the device reported
        // them: 18:04 in, 18:07 out.
        punch('in-1804', DAY, '18:04', 'check_in', 'discarded_noise'),
        punch('out-1807', DAY, '18:07', 'check_out', 'discarded_noise'),
        punch('out-0600', NEXT_DAY, '06:00', 'check_out'),
      ],
      'oldest_plausible',
      20,
      20,
      roster,
    )

    expect(
      result.shifts.map((shift) => [shift.inPunch.id, shift.outPunch.id]),
      'the rescue must still form both shifts — this is a trim, not a refusal',
    ).toEqual([
      ['in-0600', 'out-1807'],
      ['in-1804', 'out-0600'],
    ])

    const [first, second] = result.shifts
    expect(
      first?.trimmedOutAt,
      'PD-673 §15 — the earlier pair ends at the later pair’s check-in, so the two never overlap',
    ).toBe(at(DAY, '18:04'))
    expect(
      first?.durationSeconds,
      'the trimmed pair is 12 h 04 m, not the 12 h 07 m the raw punches span',
    ).toBe(12 * 3600 + 4 * 60)

    // The later pair is untouched: trimming shortens the EARLIER segment only.
    expect(second?.trimmedOutAt).toBeNull()
    expect(second?.durationSeconds).toBe(11 * 3600 + 56 * 60)

    // The load-bearing invariant: attributed device pairs of one person may not overlap, and
    // `[06:00,18:04)` / `[18:04,06:00)` is exactly the half-open boundary that satisfies it.
    const firstOut = new Date(first!.trimmedOutAt ?? first!.outPunch.punchedAt).getTime()
    const secondIn = new Date(second!.inPunch.punchedAt).getTime()
    expect(
      firstOut,
      'R1’s exclusion constraint is `[in_at,out_at)`: the earlier pair must end exactly where the later begins',
    ).toBe(secondIn)

    // The discarded punches are still roster-assisted evidence, and the 18:07 check-out is
    // still the earlier pair's out EVENT — the instant on the punch never moved.
    expect(first?.rosterAssisted).toBe(true)
    expect(first?.outPunch.punchedAt).toBe(at(DAY, '18:07'))
  })

  it('leaves non-overlapping rescue pairs exactly as the machine formed them', () => {
    // The trim must not fire on the ordinary case: a check-out that lands before the next
    // check-in is not an overlap, and shortening it would lose real time.
    const result = runPairingMachine(
      [
        punch('in-0600', DAY, '06:00', 'check_in'),
        punch('in-1807', DAY, '18:07', 'check_in', 'discarded_noise'),
        punch('out-1800', DAY, '18:00', 'check_out', 'discarded_noise'),
        punch('out-0600', NEXT_DAY, '06:00', 'check_out'),
      ],
      'oldest_plausible',
      20,
      20,
      roster,
    )

    expect(result.shifts).toHaveLength(2)
    for (const shift of result.shifts) {
      expect(shift.trimmedOutAt, 'a pair that does not overlap is left alone').toBeNull()
    }
    // The exact real spans survive: 06:00 → 18:00 is 12 h, and 18:07 → 06:00 is 11 h 53 m.
    // Trimming that pair would have silently cost this worker 7 minutes of paid time.
    expect(result.shifts.map((shift) => shift.durationSeconds)).toEqual([12 * 3600, 11 * 3600 + 53 * 60])
  })
})
