import { describe, expect, it } from 'vitest'
import { runPairingMachine, type RosterWindowLookup } from '../../../src/operations/attendance/cleaning/state-machine.js'
import type { StreamPunch } from '../../../src/operations/attendance/cleaning/streams.js'
import {
  groupSegmentEntryDate,
  type ShiftGroupingWindowLookup,
} from '../../../src/operations/attendance/segments/shift-grouping.js'
import type { RosterShiftWindow } from '../../../src/operations/attendance/cleaning/roster-window.js'

/**
 * `gates/inout/shift-grouping.spec.ts` — PD-673 R1 / study §16's ONE shift-grouping rule,
 * unit-tested on the six shapes the rule has to answer.
 *
 * ## Why a unit spec
 * The rule is a PURE function over (check-in instant, roster window, previous segment). Every
 * interesting case is a calendar relationship, not a pipeline fact, so the table below drives
 * it directly — no import batch, no HTTP, no fixture. The two machine-level cases at the
 * bottom are the ones that matter for the product claim, and they go through
 * `runPairingMachine` — the real pairing core — to prove pairing assigns `entry_date` with
 * this rule rather than with a date of its own.
 *
 * ## Amman, always
 * `at()` composes +03:00 with no DST, the idiom `fixtures/inout/index.ts` uses. A wall-clock
 * string is never reinterpreted, because a `new Date('22:00')` would silently mean UTC and
 * every window comparison in the rule would be off by three hours.
 */

const DAY = '2026-07-08'
const NEXT_DAY = '2026-07-09'

function at(date: string, clock: string): string {
  return `${date}T${clock}:00+03:00`
}

/** A `rostering_shift_windows()` row: `HH:MM:SS` wall clock plus the seam flag. */
function windowOf(start: string, end: string, crossesMidnight = false): RosterShiftWindow {
  return { windowStart: `${start}:00`, windowEnd: `${end}:00`, crossesMidnight }
}

/** The batch-shaped lookup shape, built here as a plain map so the spec owns its own roster. */
function lookupFor(windows: Record<string, RosterShiftWindow>): ShiftGroupingWindowLookup {
  return (personId, entryDate) => (personId === 'p1' ? (windows[entryDate] ?? null) : null)
}

const NO_WINDOWS: ShiftGroupingWindowLookup = () => null

describe('PD-673 §16 · the shift-grouping rule decides a segment entry_date', () => {
  it('a plain day shift lands on the roster day its window holds', () => {
    const windows = lookupFor({ [DAY]: windowOf('08:00', '18:00') })
    const onTime = groupSegmentEntryDate({ inAt: at(DAY, '08:00'), personId: 'p1', windows })
    expect(onTime).toMatchObject({ entryDate: DAY, basis: 'roster_window' })

    // A late arrival inside the 2 h tolerance is still that roster day, not a second one.
    const late = groupSegmentEntryDate({ inAt: at(DAY, '07:30'), personId: 'p1', windows })
    expect(late).toMatchObject({ entryDate: DAY, basis: 'roster_window' })
  })

  it('a night shift split at 02:00 keeps 03:00–06:00 on the 22:00 roster day', () => {
    // The one case the rule exists for: 22:00 → 02:00 closes, and the 03:00 check-in is an
    // hour past that window. Without the tolerance the second segment opens a new day and the
    // employee is recorded as working two days for one shift.
    const windows = lookupFor({ [DAY]: windowOf('22:00', '02:00', true) })
    const first = groupSegmentEntryDate({ inAt: at(DAY, '22:00'), personId: 'p1', windows })
    expect(first).toMatchObject({ entryDate: DAY, basis: 'roster_window' })

    const second = groupSegmentEntryDate({
      inAt: at(NEXT_DAY, '03:00'),
      personId: 'p1',
      windows,
      previous: { entryDate: DAY, outAt: at(NEXT_DAY, '02:00') },
    })
    expect(second).toMatchObject({ entryDate: DAY, basis: 'roster_window' })
  })

  it('a split day shift keeps 14:00–18:00 on the 08:00–12:00 roster day', () => {
    // The whole-shift window owns the afternoon outright…
    const wholeDay = lookupFor({ [DAY]: windowOf('08:00', '18:00') })
    expect(groupSegmentEntryDate({ inAt: at(DAY, '14:00'), personId: 'p1', windows: wholeDay })).toMatchObject({
      entryDate: DAY,
      basis: 'roster_window',
    })

    // …and with a roster that knows only the MORNING half, 14:00 still lands on the same day:
    // the window widened by 2 h reaches exactly 14:00. Both clauses agree on the answer, which
    // is the point of fixing the order — the day never depends on which clause got there.
    const morningOnly = lookupFor({ [DAY]: windowOf('08:00', '12:00') })
    expect(
      groupSegmentEntryDate({
        inAt: at(DAY, '14:00'),
        personId: 'p1',
        windows: morningOnly,
        previous: { entryDate: DAY, outAt: at(DAY, '12:00') },
      }),
    ).toMatchObject({ entryDate: DAY, basis: 'roster_window' })

    // A check-in later the same day is a NEW segment of the same day, and the break clause has
    // no work to do: the previous segment ended on the check-in's own date, so joining them
    // could not move the answer anyway.
    expect(
      groupSegmentEntryDate({
        inAt: at(DAY, '15:00'),
        personId: 'p1',
        windows: morningOnly,
        previous: { entryDate: DAY, outAt: at(DAY, '12:00') },
      }),
    ).toMatchObject({ entryDate: DAY, basis: 'own_in_date' })

    // The break clause's real shape: the shift ran PAST midnight, so its tail belongs to the
    // day it opened. A 20:00 → 23:00 segment followed by a 01:00 check-in is a 2 h break,
    // inside the 4 h ceiling, and the previous exit falls on the day before the check-in.
    expect(
      groupSegmentEntryDate({
        inAt: at(NEXT_DAY, '01:00'),
        personId: 'p1',
        windows: NO_WINDOWS,
        previous: { entryDate: DAY, outAt: at(DAY, '23:00') },
      }),
    ).toMatchObject({ entryDate: DAY, basis: 'previous_segment' })
  })

  it('a same-day handover is a new shift, not a break (WS-C2, corpus-found)', () => {
    // The corpus's 2026-07-02 shape, found by running the rule over the July export: an
    // employee's shift ended at 05:58 and they clocked in again at 06:12. The gap is FOURTEEN
    // MINUTES, which passes any `split_break_max` ever chosen, so a bare gap test joined the
    // 06:12 check-in to the previous segment's day and moved `06:12→18:01` + `18:05→06:14`
    // — a full day the customer's own sheet records on 07-02 — onto 07-01. The break clause
    // now requires the previous exit to fall on the day BEFORE the check-in, which is the only
    // shape where the check-in can be the tail of a shift that started yesterday.
    const result = groupSegmentEntryDate({
      inAt: at(DAY, '06:12'),
      personId: 'p1',
      windows: NO_WINDOWS,
      previous: { entryDate: '2026-07-01', outAt: at(DAY, '05:58') },
    })
    expect(result).toMatchObject({ entryDate: DAY, basis: 'own_in_date' })
  })

  it('the break clause cannot ratchet the date backwards day after day (WS-C2, corpus-found)', () => {
    // Read rule 2 transitively and it compounds: each segment's "previous day" is the previous
    // segment's ASSIGNED day, so a worker whose shifts each start within `split_break_max` of
    // the last exit drags the entry_date back one day per segment. The corpus's continuous-loop
    // individual produced four consecutive 22-hour loops on ONE `entry_date` — a day carrying
    // 90 hours — this way. A previous day further back than one is a different day's work.
    const result = groupSegmentEntryDate({
      inAt: at(DAY, '15:18'),
      personId: 'p1',
      windows: NO_WINDOWS,
      // The previous segment had itself been dragged back to the 1st; this is the 3rd hop.
      previous: { entryDate: '2026-07-01', outAt: at(DAY, '13:36') },
    })
    expect(result).toMatchObject({ entryDate: DAY, basis: 'own_in_date' })
  })

  it('a 24-hour coverage window keeps the hours after its own end (WS-C2, corpus-found)', () => {
    // A 06:00 → 06:00 coverage day is read as the LITERAL window — 06:00 on the anchor day
    // through 06:00 the next — exactly as a 22:00 → 02:00 night is. Reading it instead as
    // "the anchor day 00:00–24:00" silently dropped the tail: the 05:00 check-in on the
    // following morning belongs to a shift that started the evening before, and the customer
    // records it there.
    const cover = lookupFor({ [DAY]: windowOf('06:00', '06:00', true) })
    expect(
      groupSegmentEntryDate({ inAt: at(NEXT_DAY, '05:00'), personId: 'p1', windows: cover }),
    ).toMatchObject({ entryDate: DAY, basis: 'roster_window' })
    // …and a 24 h window still does not swallow a second day.
    expect(
      groupSegmentEntryDate({ inAt: at(NEXT_DAY, '09:00'), personId: 'p1', windows: cover }),
    ).toMatchObject({ entryDate: NEXT_DAY, basis: 'own_in_date' })
  })

  it('with no roster at all the segment falls to its own Amman IN date', () => {
    expect(groupSegmentEntryDate({ inAt: at(NEXT_DAY, '03:00'), personId: 'p1', windows: NO_WINDOWS })).toMatchObject({
      entryDate: NEXT_DAY,
      basis: 'own_in_date',
    })
  })

  it('a check-in outside every window belongs to its own date, not to a neighbour’s', () => {
    // 23:00 is five hours past the 18:00 window end — past even the 2 h tolerance — so no
    // roster day claims it. Guessing the nearest window here would silently move a punch onto
    // a day the supervisor never rostered.
    const windows = lookupFor({ [DAY]: windowOf('08:00', '18:00') })
    expect(groupSegmentEntryDate({ inAt: at(DAY, '23:00'), personId: 'p1', windows })).toMatchObject({
      entryDate: DAY,
      basis: 'own_in_date',
    })
  })

  it('a break longer than split_break_max starts a new day', () => {
    // An afternoon restart at 08:00 the NEXT morning is 20 h after the 12:00 exit. It is a
    // second shift, not a long break, and gluing it to the previous day would pay a night.
    const morningOnly = lookupFor({ [DAY]: windowOf('08:00', '12:00') })
    expect(
      groupSegmentEntryDate({
        inAt: at(NEXT_DAY, '08:00'),
        personId: 'p1',
        windows: morningOnly,
        previous: { entryDate: DAY, outAt: at(DAY, '12:00') },
      }),
    ).toMatchObject({ entryDate: NEXT_DAY, basis: 'own_in_date' })
  })
})

/** One `punch_event` as the machine sees it. `state` and `cleaning` are the two columns the
 *  roster-rescue and candidate rules read; everything else is carried for evidence. */
function punch(id: string, date: string, clock: string, punchState: 'check_in' | 'check_out'): StreamPunch {
  return {
    id,
    punchedAt: at(date, clock),
    punchState,
    personId: 'p1',
    rawBadge: '9011',
    deviceSerial: 'WSA-WIT-DEV-01',
    sourceRowNo: null,
    cleaningState: 'kept',
  }
}

describe('PD-673 §16 · pairing assigns entry_date with that rule', () => {
  it('a device night split lands as two segments on ONE entry date', () => {
    // The pairing-level half of the rule: today every pair takes its own IN date, which is
    // what splits 22:00–02:00 + 03:00–06:00 across two roster days. The machine is the real
    // one, with the roster lookup `pair()` hands it.
    const windows = new Map([['p1', new Map([[DAY, windowOf('22:00', '02:00', true)]])]])
    const roster: RosterWindowLookup = (personId, entryDate) => windows.get(personId)?.get(entryDate) ?? null

    const result = runPairingMachine(
      [
        punch('in-1', DAY, '22:00', 'check_in'),
        punch('out-1', NEXT_DAY, '02:00', 'check_out'),
        punch('in-2', NEXT_DAY, '03:00', 'check_in'),
        punch('out-2', NEXT_DAY, '06:00', 'check_out'),
      ],
      'oldest_plausible',
      20,
      20,
      roster,
    )

    expect(result.shifts.map((shift) => [shift.inPunch.id, shift.outPunch.id])).toEqual([
      ['in-1', 'out-1'],
      ['in-2', 'out-2'],
    ])
    expect(
      result.shifts.map((shift) => shift.entryDate),
      'PD-673 §16 — both halves of one night shift belong to the 22:00 roster day',
    ).toEqual([DAY, DAY])
    expect(
      result.shifts.map((shift) => shift.durationSeconds),
      'the segments keep their exact real durations — grouping moves the day, never the clock',
    ).toEqual([4 * 3600, 3 * 3600])
    // Nothing is residue: a worker mid-shift is not an exception.
    expect(result.orphanIn).toEqual([])
    expect(result.orphanOut).toEqual([])
    expect(result.strayIn).toEqual([])
  })
})
