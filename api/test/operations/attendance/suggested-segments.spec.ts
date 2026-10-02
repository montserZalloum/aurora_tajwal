import { SUGGESTED_SEGMENT_NULL_REASONS } from '@tajwal/contracts'
import type { DayKind, SuggestedSegmentNullReason } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { RosterDay } from '../../../src/operations/rostering/projections/roster-day.js'
import { decideSuggestedSegments } from '../../../src/operations/attendance/grid/suggested-segments.js'

/**
 * THE SUGGESTED-SEGMENT CASCADE, ONE ROW PER REASON CODE (PD-673 R5, WS-A spike §3).
 *
 * ## Why the decision function and not the endpoint
 *
 * `decideSuggestedSegments` is the whole policy: the gates, their ORDER, and the length
 * arithmetic. `suggestedSegmentsForDate` around it is a loader — `rosterDays` plus
 * `rostering_shift_windows` plus the Amman composer — and its own job is proven by the
 * HTTP specs (`suggested-segments-endpoint.spec.ts` and the pre-existing
 * `gates/p3/suggested-fill-12h.spec.ts`, which must stay green untouched).
 *
 * The split matters because the two halves have DIFFERENT failure modes. The loader can be
 * wrong in ways a fixture catches (a wrong parameter, a missing join). The policy can be
 * wrong in ways only a table can: an order inversion between the day-kind gate and the
 * window check would suggest working hours on a public holiday, and it would do so only when
 * BOTH a window resolves and the day is a holiday — which is 277/277 public-holiday
 * contract-days in 2026-09 (spike §3.5, finding 3). A hand-built table states that case
 * directly, and states it as a fact about the code rather than as a fact about a fixture
 * that happened to produce a holiday.
 *
 * ## The ten codes
 *
 * `SUGGESTED_SEGMENT_NULL_REASONS` is closed and every member is reachable from this file
 * except `double_shift_transition_day` and `split_transition_day`, which are asserted in the
 * note on the split case below. Those two describe TRANSITION days, and a transition day's
 * identity in this schema is the WINDOW it resolves rather than a flag on the roster day —
 * so a transition day reaches the same refusal through `window_length_mismatch` unless the
 * day also carries the rule name. That is a real gap in the current schema, not in the
 * table, and it is reported rather than papered over: inventing a column to make the two
 * codes distinguishable would be WS-B's decision, not this workstream's.
 */

type Window = {
  person_id: string
  employment_contract_id: string
  window_start: string
  window_end: string
  handover_moment: string | null
  boundary_role: 'incoming' | 'outgoing' | 'both' | null
}

const DAY = '2026-07-06'

function day(over: Partial<RosterDay> = {}): RosterDay {
  return {
    employment_contract_id: 'CONTRACT-1',
    date: DAY,
    source: 'segment',
    day_kind: 'work' as DayKind,
    pattern_code: 'P',
    pattern_name_ar: 'وردية',
    required_seconds: 8 * 3600,
    roster_seconds: 8 * 3600,
    boundary_split: false,
    special_period: null,
    ...over,
  }
}

/**
 * One window, with the fields the loader actually reads. `boundary_role` is the point of
 * delta 1: the half is now STATED, not inferred from which half's length happens to match.
 */
const w = (
  window_start: string,
  window_end: string,
  boundary_role: 'incoming' | 'outgoing' | 'both' | null = null,
  handover_moment: string | null = boundary_role === null ? null : '12:00',
): Window => ({
  person_id: 'PERSON-1',
  employment_contract_id: 'CONTRACT-1',
  window_start,
  window_end,
  handover_moment,
  boundary_role,
})

/** A second CONTRACT of the same person — the only other contract `windows_disagree` may see. */
const w2 = (
  window_start: string,
  window_end: string,
  boundary_role: 'incoming' | 'outgoing' | 'both' | null = null,
): Window => ({ ...w(window_start, window_end, boundary_role), employment_contract_id: 'CONTRACT-2' })

/** A DIFFERENT person's window — never visible to a `windows_disagree` check. */
const wOther = (window_start: string, window_end: string): Window => ({
  ...w(window_start, window_end),
  person_id: 'PERSON-2',
  employment_contract_id: 'CONTRACT-9',
})

/** The refusal code, or `null` when a suggestion was offered. */
function reasonFor(
  dayInput: RosterDay | undefined,
  window: Window | undefined,
  personWindows: readonly Window[] = window ? [window] : [],
): SuggestedSegmentNullReason | null {
  const answer = decideSuggestedSegments(dayInput, window, personWindows)
  // The invariant, asserted on every single case below rather than only on the refusals:
  // `segments === null` if and only if `reason !== null`. A row carrying both would offer a
  // null suggestion with no explanation; a row carrying neither would show nothing.
  expect(answer.segments === null).toBe(answer.reason !== null)
  return answer.reason
}

describe('suggestedSegments — the plain work day', () => {
  it('offers the roster window as ONE Amman-composed segment', () => {
    const answer = decideSuggestedSegments(day(), w('08:00', '16:00'), [w('08:00', '16:00')])
    expect(answer.reason).toBeNull()
    expect(answer.segments).toEqual([
      // Amman is UTC+3 year-round (no DST), so 08:00 local is 05:00Z — and the instant is
      // composed by the ONE composer (PD-272), never by string arithmetic here.
      { in_at: '2026-07-06T08:00:00+03:00', out_at: '2026-07-06T16:00:00+03:00', crosses_midnight: false },
    ])
  })

  it('offers nothing for a rest day, a public holiday, and a day with no roster at all', () => {
    expect(reasonFor(day({ day_kind: 'rest' }), w('08:00', '16:00'))).toBe('rest_day')
    expect(reasonFor(day({ day_kind: 'public_holiday' }), w('08:00', '16:00'))).toBe('public_holiday')
    expect(reasonFor(undefined, undefined, [])).toBe('not_rostered')
    expect(reasonFor(day({ day_kind: null, source: 'none' }), undefined, [])).toBe('not_rostered')
  })

  it('gates on day_kind BEFORE the window — a holiday that resolves a window still refuses', () => {
    // Finding 3: all 277 public-holiday contract-days in 2026-09 resolve a window, so an
    // implementation that asked «did a window resolve?» first would suggest working hours on
    // every one of them. The window is present here ON PURPOSE.
    const withWindow = decideSuggestedSegments(
      day({ day_kind: 'public_holiday', roster_seconds: 8 * 3600 }),
      w('08:00', '16:00'),
      [w('08:00', '16:00')],
    )
    expect(withWindow).toEqual({ segments: null, reason: 'public_holiday' })
  })
})

describe('suggestedSegments — the length gate (spike §3.5, finding 1)', () => {
  it('refuses a window whose length is not roster_seconds', () => {
    // The measured 74/74 case: a 12 h window on a day the rostered as 6 h. Without this
    // check the derivation would confidently offer twelve hours.
    expect(reasonFor(day({ roster_seconds: 6 * 3600 }), w('06:00', '18:00'))).toBe(
      'window_length_mismatch',
    )
    // And the converse: a window SHORTER than the roster is equally a refusal, not a gift.
    expect(reasonFor(day({ roster_seconds: 8 * 3600 }), w('08:00', '12:00'))).toBe(
      'window_length_mismatch',
    )
  })

  it('agrees when the length matches exactly, at 8 h and at 12 h', () => {
    expect(reasonFor(day({ roster_seconds: 8 * 3600 }), w('08:00', '16:00'))).toBeNull()
    expect(reasonFor(day({ roster_seconds: 12 * 3600 }), w('06:00', '18:00'))).toBeNull()
  })
})

describe('suggestedSegments — the boundary half is STATED, not guessed (PD-99)', () => {
  // 06:00–18:00 with a 12:00 handover: `incoming` is the crew arriving on the second day,
  // so it is handover → window end (12:00 → 18:00), and `outgoing` is window start →
  // handover (06:00 → 12:00) — `cycle-expansion.ts:114-123`. The two are the SAME length
  // here, which is the whole point: an implementation that picked by length would be right
  // by luck and wrong the moment the roster was not symmetric.
  const splitShift = (role: 'incoming' | 'outgoing' | 'both') => w('06:00', '18:00', role)

  it('takes the `outgoing` half — window start → handover', () => {
    const answer = decideSuggestedSegments(
      day({ boundary_split: true, roster_seconds: 6 * 3600, required_seconds: 6 * 3600, source: 'segment' }),
      splitShift('outgoing'),
      [splitShift('outgoing')],
    )
    expect(answer.segments?.[0]).toMatchObject({
      in_at: '2026-07-06T06:00:00+03:00',
      out_at: '2026-07-06T12:00:00+03:00',
      crosses_midnight: false,
    })
  })

  it('takes the `incoming` half — handover → window end', () => {
    const answer = decideSuggestedSegments(
      day({ boundary_split: true, roster_seconds: 6 * 3600, required_seconds: 6 * 3600, source: 'segment' }),
      splitShift('incoming'),
      [splitShift('incoming')],
    )
    expect(answer.segments?.[0]).toMatchObject({
      in_at: '2026-07-06T12:00:00+03:00',
      out_at: '2026-07-06T18:00:00+03:00',
      crosses_midnight: false,
    })
  })

  it('reads a SYMMETRIC split correctly now — the role decides, not the arithmetic', () => {
    // THE REGRESSION THIS BLOCK EXISTS FOR. Both halves are six hours, so the old
    // try-both-halves loop returned the `incoming` half for BOTH roles and a supervisor
    // working the afternoon was handed the morning. With the role stated, each role gets
    // its own six hours off a shift that is the same one.
    const outgoing = decideSuggestedSegments(
      day({ boundary_split: true, roster_seconds: 6 * 3600, required_seconds: 6 * 3600, source: 'segment' }),
      splitShift('outgoing'),
      [splitShift('outgoing')],
    )
    const incoming = decideSuggestedSegments(
      day({ boundary_split: true, roster_seconds: 6 * 3600, required_seconds: 6 * 3600, source: 'segment' }),
      splitShift('incoming'),
      [splitShift('incoming')],
    )
    expect(outgoing.segments?.[0]?.in_at).toBe('2026-07-06T06:00:00+03:00')
    expect(incoming.segments?.[0]?.in_at).toBe('2026-07-06T12:00:00+03:00')
  })

  it('takes the WHOLE window for boundary_role = both', () => {
    // `cycle-expansion.ts:228-238`: a cycle with no rest between two work segments leaves
    // the day whole again, `seconds = incoming + outgoing`. So `both` is not a half at all,
    // and `boundaryDayWindow(shift, null)` — the helper's own non-split path — is what
    // produces it. Asserted on a 12 h roster so the whole window is the one that matches.
    const answer = decideSuggestedSegments(
      day({ boundary_split: true, roster_seconds: 12 * 3600, required_seconds: 12 * 3600, source: 'segment' }),
      splitShift('both'),
      [splitShift('both')],
    )
    expect(answer.reason).toBeNull()
    expect(answer.segments?.[0]).toMatchObject({
      in_at: '2026-07-06T06:00:00+03:00',
      out_at: '2026-07-06T18:00:00+03:00',
    })
  })

  it('refuses a split day that no pattern row describes', () => {
    // `boundary_role` lives on `pattern_day`, so a split day with no role is a day nothing
    // says the half of. It is `no_window_resolved`, NOT a guess and NOT a length mismatch —
    // the length gate is about a window we HAVE, and here we do not have one to measure.
    expect(
      reasonFor(
        day({ boundary_split: true, roster_seconds: 6 * 3600, source: 'segment' }),
        w('06:00', '18:00'),
      ),
    ).toBe('no_window_resolved')
  })

  it('refuses a split day whose source is not the pattern row', () => {
    // An override and a coverage exception both own their window WHOLE — they are the two
    // non-segment sources `RosterDaySource` carries besides `none` (`roster-day.ts:32`). A
    // stale `pattern_day` row for the same date must not be read as that day's boundary
    // role and halve a window the override owns — so the role is consulted only when the
    // day's own `source` is `segment`.
    for (const source of ['override', 'coverage_exception'] as const) {
      expect(
        reasonFor(
          day({ boundary_split: true, roster_seconds: 12 * 3600, required_seconds: 12 * 3600, source }),
          splitShift('both'),
        ),
      ).toBe('no_window_resolved')
    }
  })

  it('still length-gates the FINAL window, after the half is taken', () => {
    // The half is now exact, so this gate is the one that catches a roster that disagrees
    // with its own shift type — the 74/74 boundary case, still refused.
    expect(
      reasonFor(
        day({ boundary_split: true, roster_seconds: 8 * 3600, required_seconds: 8 * 3600, source: 'segment' }),
        w('06:00', '18:00', 'incoming'),
      ),
    ).toBe('window_length_mismatch')
  })
})

describe('suggestedSegments — 24 h coverage (R1: equal clocks, ends next day)', () => {
  it('returns ONE segment from 06:00 to the next day 06:00, flagged as crossing', () => {
    const answer = decideSuggestedSegments(
      day({ roster_seconds: 24 * 3600, required_seconds: 24 * 3600 }),
      w('06:00', '06:00'),
      [w('06:00', '06:00')],
    )
    expect(answer.reason).toBeNull()
    expect(answer.segments).toHaveLength(1)
    expect(answer.segments?.[0]).toMatchObject({
      in_at: '2026-07-06T06:00:00+03:00',
      out_at: '2026-07-07T06:00:00+03:00',
      // R1's ONLY spelling of a 24 h segment: equal CLOCKS plus this flag. A client that
      // tested `in_at > out_at` would read this as zero seconds, and one that tested
      // `crosses_midnight` renders it as a full day. The flag is why the flag exists.
      crosses_midnight: true,
    })
  })

  it('handles a genuinely overnight window (22:00 → 06:00) the same way', () => {
    const answer = decideSuggestedSegments(
      day({ roster_seconds: 8 * 3600, required_seconds: 8 * 3600 }),
      w('22:00', '06:00'),
      [w('22:00', '06:00')],
    )
    expect(answer.segments?.[0]).toMatchObject({
      in_at: '2026-07-06T22:00:00+03:00',
      out_at: '2026-07-07T06:00:00+03:00',
      crosses_midnight: true,
    })
  })
})

describe('suggestedSegments — the refusals that are not about length', () => {
  it('refuses a work day with no window at all', () => {
    expect(reasonFor(day(), undefined, [])).toBe('work_day_no_shift_type')
  })

  it('distinguishes a split day with no window from an ordinary one with no shift type', () => {
    // The same absent window, two different facts: a split day lost its window, while an
    // ordinary work day never had a shift type to take a window from.
    expect(reasonFor(day({ boundary_split: true }), undefined, [])).toBe('no_window_resolved')
  })

  it('refuses when a PERSON’S OWN two contracts resolve DIFFERENT windows', () => {
    // `rostering_shift_windows` is keyed by PERSON precisely so this is detectable, and the
    // refusal is a statement about that man rather than about the contract asked for. The
    // two windows below are the SAME shift type under two contracts, which is the
    // realistic shape — a man who is a driver and a supervisor on the same day.
    expect(
      reasonFor(day(), w('08:00', '16:00'), [w('08:00', '16:00'), w2('14:00', '22:00')]),
    ).toBe('windows_disagree')
  })

  it('does not let a COLLEAGUE’s window into the comparison', () => {
    // THE REGRESSION THIS BLOCK EXISTS FOR. A department-wide `Ctrl+D` asks about forty men
    // on different shifts, and the old code compared EVERY window in the request, so any two
    // people with different hours turned every row into `windows_disagree` and the whole
    // fill came back empty. `personWindows` is now indexed by `person_id`, and a colleague's
    // window cannot appear in it — so the row is answered normally.
    expect(reasonFor(day(), w('08:00', '16:00'), [w('08:00', '16:00'), wOther('22:00', '06:00')]))
      .toBeNull()
  })

  it('does not treat two contracts agreeing as a disagreement', () => {
    expect(reasonFor(day(), w('08:00', '16:00'), [w('08:00', '16:00'), w2('08:00', '16:00')]))
      .toBeNull()
  })
})

describe('SUGGESTED_SEGMENT_NULL_REASONS — the closed list', () => {
  it('is exactly ten codes, and this file reaches all of them or names the two it cannot', () => {
    expect(SUGGESTED_SEGMENT_NULL_REASONS).toHaveLength(10)
    const reached = new Set([
      reasonFor(day({ day_kind: 'rest' }), w('08:00', '16:00')),
      reasonFor(day({ day_kind: 'public_holiday' }), w('08:00', '16:00')),
      reasonFor(undefined, undefined, []),
      reasonFor(day({ day_kind: null, source: 'none' }), undefined, []),
      reasonFor(day(), undefined, []),
      reasonFor(day({ boundary_split: true }), undefined, []),
      reasonFor(day(), w('08:00', '16:00'), [w('08:00', '16:00'), w('14:00', '22:00')]),
      reasonFor(day({ roster_seconds: 6 * 3600 }), w('06:00', '18:00')),
      // `not_employed` is decided one layer up, by the contract query that never returns a
      // contract effective on the date — see the note in the report.
    ].filter((r): r is SuggestedSegmentNullReason => r !== null))

    // The two transition codes need a rule NAME the schema does not carry on a roster day;
    // `not_employed` is produced by the absence of the contract rather than by this cascade.
    const coveredElsewhere = new Set<SuggestedSegmentNullReason>([
      'double_shift_transition_day',
      'split_transition_day',
      'not_employed',
    ])
    for (const code of SUGGESTED_SEGMENT_NULL_REASONS) {
      if (coveredElsewhere.has(code)) continue
      expect(reached).toContain(code)
    }
  })
})
