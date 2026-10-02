import { describe, expect, it } from 'vitest'
import { segmentInputsSchema } from '@tajwal/contracts'
import type { AttendanceSegment, SegmentOrigin, SuggestedSegment } from '@tajwal/contracts'
import { isDayChange } from '../../src/pages/attendance/T02/logic'
import {
  CONFLICT_AR,
  EXEMPT_AR,
  NO_TIMES_AR,
  SEGMENT_ORIGIN_AR,
  ammanClockOf,
  draftOfSegment,
  draftOfSuggestion,
  isRowEditable,
  segmentRowModel,
  segmentSummaryAr,
  toSegmentInputs,
} from '../../src/pages/attendance/segment-rows'

/**
 * T-2's pure seam, no DOM — and after PD-673 R1 it is `segment-rows.ts` rather than
 * `T02/logic.ts`, because T-2, T-3 and T-10 all ask the SAME four questions of a day and
 * must not answer them three ways:
 *
 *   1. which of the seven states is this day?   → `segmentRowModel`
 *   2. may a supervisor type into it?            → `isRowEditable`
 *   3. what does the row say in plain Arabic?    → `segmentSummaryAr`
 *   4. what goes on the wire?                   → `toSegmentInputs`
 *
 * The DOM specs (`t02.spec.tsx`, `t03.spec.tsx`, `t10.spec.tsx`) prove the wiring; this
 * file proves the RULES, and it is where a 24 h day is caught before it reaches a screen.
 */

function segment(over: Partial<AttendanceSegment> = {}): AttendanceSegment {
  return {
    pair_id: 'PAIR-1',
    in_at: '2026-08-18T08:00:00+03:00',
    out_at: '2026-08-18T16:00:00+03:00',
    origin: 'device',
    crosses_midnight: false,
    ...over,
  }
}

function suggestion(over: Partial<SuggestedSegment> = {}): SuggestedSegment {
  return { in_at: '2026-08-18T08:00:00+03:00', out_at: '2026-08-18T16:00:00+03:00', crosses_midnight: false, ...over }
}

const BLANK = { contractExempt: false, segments: [] as AttendanceSegment[], suggestion: [] as SuggestedSegment[], hasRecord: false, timesUnknown: false }

describe('segmentRowModel — which of the seven states a day is', () => {
  it('reads an exempt contract-day as exempt even when it carries stray punches', () => {
    // R9: the exempt carve-out deliberately never PAIRS a fixed-pay exempt man's stray
    // punches, so `segments` can be non-empty on an exempt day. A model that branched on
    // `segments.length` first would offer him a clock pair he cannot claim.
    const model = segmentRowModel({ ...BLANK, contractExempt: true, segments: [segment()] })
    expect(model.state).toBe('exempt')
    expect(segmentSummaryAr(model)).toBe(EXEMPT_AR)
    expect(isRowEditable(model)).toBe(false)
  })

  it('reads a device day as read-only, and a half-device day as a conflict for T-6', () => {
    const device = segmentRowModel({ ...BLANK, segments: [segment({ origin: 'device' })] })
    expect(device.state).toBe('device')
    expect(isRowEditable(device)).toBe(false)

    // R7 + §15: one device half beside one typed half is the conflict T-6 resolves. A row
    // that let a supervisor type over it would decide the conflict in the wrong place.
    const mixed = segmentRowModel({
      ...BLANK,
      segments: [segment({ origin: 'device' }), segment({ pair_id: 'PAIR-2', in_at: '2026-08-18T18:00:00+03:00', out_at: '2026-08-18T20:00:00+03:00', origin: 'supervisor_typed' })],
    })
    expect(mixed.state).toBe('mixed')
    expect(segmentSummaryAr(mixed)).toBe(CONFLICT_AR)
    expect(isRowEditable(mixed)).toBe(false)
  })

  it('reads a supervisor-only day as editable and a roster proposal as awaiting one Enter', () => {
    const accepted = segmentRowModel({ ...BLANK, hasRecord: true, segments: [segment({ origin: 'supervisor_typed' })] })
    expect(accepted.state).toBe('accepted')
    expect(isRowEditable(accepted)).toBe(true)

    const proposed = segmentRowModel({ ...BLANK, suggestion: [suggestion()] })
    expect(proposed.state).toBe('suggested')
    expect(isRowEditable(proposed)).toBe(true)
  })

  it('reads a totals-only record as «بلا أوقات» and never as a blank row', () => {
    // §15 / PD-126: a legacy capture has real payable hours and NO clocks. Rendering it blank
    // would invite a supervisor to re-enter hours the system already holds.
    const legacy = segmentRowModel({ ...BLANK, hasRecord: true, timesUnknown: true, segments: [] })
    expect(legacy.state).toBe('legacy')
    expect(segmentSummaryAr(legacy)).toBe(NO_TIMES_AR)
  })

  it('reports a 24 h or overnight day as crossing midnight so it is never read as zero', () => {
    const model = segmentRowModel({
      ...BLANK,
      hasRecord: true,
      segments: [segment({ in_at: '2026-08-18T08:00:00+03:00', out_at: '2026-08-19T08:00:00+03:00', crosses_midnight: true, origin: 'supervisor_typed' })],
    })
    expect(model.crossesMidnight).toBe(true)
  })
})

describe('ammanClockOf — the instant a supervisor reads', () => {
  it('takes the Amman wall clock off the instant, never the browser zone', () => {
    // CONVENTIONS §3: the server already composed these in Amman, so the string's own offset
    // IS the answer. Re-converting through the client would show the tablet's local hour.
    expect(ammanClockOf('2026-08-18T08:00:00+03:00')).toBe('08:00')
    expect(ammanClockOf('2026-08-18T23:45:00+03:00')).toBe('23:45')
  })

  it('spells a 24 h segment as EQUAL clocks plus ends_next_day (R1)', () => {
    // The failure this catches: equal clocks with the flag off compose to a silent 86 400 s,
    // and equal clocks with no flag at all are refused at the boundary.
    const draft = draftOfSegment(segment({ in_at: '2026-08-18T08:00:00+03:00', out_at: '2026-08-19T08:00:00+03:00', crosses_midnight: true }))
    expect(ammanClockOf(draft.in_at)).toBe(ammanClockOf(draft.out_at))
    expect(draft.ends_next_day).toBe(true)
    expect(segmentInputsSchema.safeParse(toSegmentInputs([draft])).success).toBe(true)
  })

  it('prefills a roster proposal with the same 24 h spelling a stored segment gets', () => {
    // §20: the prefilled pair IS the proposal's own clocks. If the prefill dropped the flag a
    // 24 h proposal would render as «08:00 – 08:00» and read as a zero-length day.
    const draft = draftOfSuggestion(
      suggestion({ in_at: '2026-08-18T08:00:00+03:00', out_at: '2026-08-19T08:00:00+03:00', crosses_midnight: true }),
    )
    expect(draft.ends_next_day).toBe(true)
    expect(segmentInputsSchema.safeParse(toSegmentInputs([draft])).success).toBe(true)
  })

  it('spells an overnight shift by the ordering rule, with no flag', () => {
    const draft = draftOfSegment(segment({ in_at: '2026-08-18T22:00:00+03:00', out_at: '2026-08-19T06:00:00+03:00', crosses_midnight: true }))
    expect(draft.in_at).toBe('22:00')
    expect(draft.out_at).toBe('06:00')
    expect(draft.ends_next_day).toBe(false)
    expect(segmentInputsSchema.safeParse(toSegmentInputs([draft])).success).toBe(true)
  })
})

describe('toSegmentInputs — what goes on the wire', () => {
  it('omits a midnight flag the supervisor never set', () => {
    const wire = toSegmentInputs([{ in_at: '08:00', out_at: '16:00', ends_next_day: false, starts_next_day: false }])
    expect(wire[0]).toEqual({ in_at: '08:00', out_at: '16:00' })
    expect('ends_next_day' in wire[0]!).toBe(false)
  })

  it('keeps a back-to-back split legal, because touching at an instant is not an overlap', () => {
    // §15.1's half-open `[)` rule: 12:00-out / 12:00-in is the ordinary two-shift day.
    const parsed = segmentInputsSchema.safeParse(
      toSegmentInputs([
        { in_at: '08:00', out_at: '12:00', ends_next_day: false, starts_next_day: false },
        { in_at: '12:00', out_at: '16:00', ends_next_day: false, starts_next_day: false },
      ]),
    )
    expect(parsed.success).toBe(true)
  })

  it('refuses two overlapping periods, so the sheet reports it before the server does', () => {
    const parsed = segmentInputsSchema.safeParse(
      toSegmentInputs([
        { in_at: '08:00', out_at: '12:00', ends_next_day: false, starts_next_day: false },
        { in_at: '11:00', out_at: '16:00', ends_next_day: false, starts_next_day: false },
      ]),
    )
    expect(parsed.success).toBe(false)
  })
})

describe('SEGMENT_ORIGIN_AR — who vouches, in the user’s words', () => {
  it('names all four origins in plain Arabic and never by the enum key', () => {
    const pairs: [SegmentOrigin, string][] = [
      ['device', 'من الجهاز'],
      ['device_repaired', 'مصلح'],
      ['supervisor_typed', 'يدوي'],
      ['roster_suggestion_accepted', 'مقترح من الروستر — اعتمده المشرف'],
    ]
    for (const [origin, arabic] of pairs) expect(SEGMENT_ORIGIN_AR[origin]).toBe(arabic)
    for (const arabic of Object.values(SEGMENT_ORIGIN_AR)) {
      expect(arabic).not.toMatch(/[A-Za-z]/)
    }
  })
})

describe('isDayChange', () => {
  it('treats the first department landing on the same day as no change at all', () => {
    expect(isDayChange(null, '|2026-08-18')).toBe(false)
    expect(isDayChange('|2026-08-18', 'D1|2026-08-18')).toBe(false)
    expect(isDayChange('D1|2026-08-18', 'D1|2026-08-19')).toBe(true)
    expect(isDayChange('D1|2026-08-18', 'D2|2026-08-18')).toBe(true)
  })
})
