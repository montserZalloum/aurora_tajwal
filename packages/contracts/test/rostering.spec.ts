import { describe, expect, it } from 'vitest'
import { Hours } from '../src/money.js'
import {
  asRequiredHours,
  asRosterHours,
  unbrand,
  type RequiredHours,
  type RosterHours,
} from '../src/rostering/hours.js'
import { boundarySplit, offsetSeconds } from '../src/rostering/shift-type.js'
import { createCycleSchema } from '../src/rostering/cycle.js'
import { patternFitsDepartment } from '../src/rostering/pattern.js'
import { createSpecialPeriodSchema } from '../src/rostering/special-period.js'

/**
 * The two pieces of phase-2 arithmetic that live in the contracts package, and the type
 * distinction the whole phase turns on (PRD-INV-22).
 *
 * Golden numbers are the corpus's: 06:00–18:00 handed over at 12:00 gives 6 + 6 and
 * produces all 58 of Phosphate A1's boundary Sundays; 18:00–06:00 handed over at 18:00
 * gives zero, which is why A2 has none all year; and ×0.75 turns twelve hours into nine
 * and eight into six, the only two special-period mappings the corpus confirms.
 */

describe('shift windows — the handover moment generates the boundary day (FR-ROS-3a)', () => {
  it('unrolls a window across midnight rather than going negative', () => {
    expect(offsetSeconds('06:00', '12:00')).toBe(6 * 3600)
    expect(
      offsetSeconds('18:00', '06:00'),
      'an evening shift is twelve hours long, not minus twelve',
    ).toBe(12 * 3600)
    expect(offsetSeconds('18:00', '18:00')).toBe(0)
  })

  it('splits 6 + 6 when the handover is strictly inside the window', () => {
    expect(
      boundarySplit({ window_start: '06:00', window_end: '18:00', handover_moment: '12:00' }),
    ).toEqual({ outgoing_seconds: 6 * 3600, incoming_seconds: 6 * 3600, splits: true })
  })

  it('transfers the whole shift when the handover is on an edge', () => {
    expect(
      boundarySplit({ window_start: '18:00', window_end: '06:00', handover_moment: '18:00' }),
      'Phosphate evening: the incoming crew takes the whole 12 h, so A2 has no six-hour days',
    ).toEqual({ outgoing_seconds: 0, incoming_seconds: 12 * 3600, splits: false })

    // THE OTHER EDGE IS THE MIRROR IMAGE, NOT THE SAME CASE (PD-92). Found by P2-T04's
    // lane against `gates/p2/generator-handover-split.spec.ts`, whose thirteen-row table
    // reads `['06:00', 0, 43_200]` and `['18:00', 43_200, 0]`. The first version of
    // `boundarySplit` answered "incoming takes it all" to BOTH, and the closure assertion
    // below could never see it: 0 + 43,200 and 43,200 + 0 are the same total. A flip
    // resolving `split_at_handover` on such a shift would have credited the transition day
    // to the pattern the man was arriving on instead of the one he was leaving — which is
    // the exact hours-vanish-at-a-flip failure PD-69/PD-71 are written against.
    expect(
      boundarySplit({ window_start: '06:00', window_end: '18:00', handover_moment: '18:00' }),
      "handed over as its own window closes: nobody arrives inside it, so the LEAVING crew keeps all 12 h",
    ).toEqual({ outgoing_seconds: 12 * 3600, incoming_seconds: 0, splits: false })

    expect(
      boundarySplit({ window_start: '06:00', window_end: '18:00', handover_moment: '06:00' }),
      'and handed over as it opens: the ARRIVING crew takes all 12 h — the mirror of the line above',
    ).toEqual({ outgoing_seconds: 0, incoming_seconds: 12 * 3600, splits: false })

    // A 24-hour window: `window_end === window_start` reads as zero elapsed through
    // `offsetSeconds` alone, where migration 0200's CHECK says 86,400 (PD-92).
    expect(
      boundarySplit({ window_start: '06:00', window_end: '06:00', handover_moment: '18:00' }),
      'a 24-hour window is 86,400 s, and 18:00 splits it 12 + 12',
    ).toEqual({ outgoing_seconds: 12 * 3600, incoming_seconds: 12 * 3600, splits: true })

    expect(
      boundarySplit({ window_start: '06:00', window_end: '18:00', handover_moment: null }),
      'a shift with no handover never splits',
    ).toEqual({ outgoing_seconds: 0, incoming_seconds: 12 * 3600, splits: false })
  })

  it('refuses an explicit_hours value that is not a whole number of seconds', () => {
    // PD-95. `adjust_value` carries four decimal places because the column is
    // NUMERIC(10,4) — and four decimal places of an HOUR is 0.36 s, finer than the unit
    // this schema stores durations in. `Hours.fromDecimalHours` refuses such a value
    // («a fractional second is a unit error somewhere upstream»); the projection's SQL,
    // computing the same rule, was rounding it silently. The API accepted the input that
    // separated them, so one window could be 23,400 s to the projection and a thrown
    // RangeError to every TypeScript caller of the same row.
    const window = {
      scope_kind: 'site' as const,
      scope_ref: 'STE0000000000000000000001',
      valid_from: '2026-02-18',
      valid_to: '2026-03-20',
      name_ar: 'نافذة تجريبية',
    }
    expect(
      createSpecialPeriodSchema.safeParse({
        ...window,
        adjust_kind: 'explicit_hours',
        adjust_value: '6.5001',
      }).success,
      '6.5001 h is 23,400.36 s — refused at the edge, not rounded downstream',
    ).toBe(false)

    expect(
      createSpecialPeriodSchema.safeParse({
        ...window,
        adjust_kind: 'explicit_hours',
        adjust_value: '6.0000',
      }).success,
      'and the س7 residue itself still parses: 8 h becomes 6 h exactly',
    ).toBe(true)

    expect(
      createSpecialPeriodSchema.safeParse({
        ...window,
        adjust_kind: 'ratio',
        adjust_value: '0.7500',
      }).success,
      'a RATIO needs no such rule — it truncates toward zero in both implementations',
    ).toBe(true)
  })

  it('gives 4 + 8 at 10:00 with no code path of its own', () => {
    // The requirement, not an example: a site that moves its handover needs a
    // configuration change and not a data migration (FR-ROS-1).
    expect(
      boundarySplit({ window_start: '06:00', window_end: '18:00', handover_moment: '10:00' }),
    ).toEqual({ outgoing_seconds: 4 * 3600, incoming_seconds: 8 * 3600, splits: true })
  })

  it('keeps outgoing + incoming = nominal for every handover in the window', () => {
    // The closure the 403-day plan rests on: a morning block is 6 + 6×12 + 6 = 84 h over
    // eight calendar days and an evening block is 7 × 12 = 84 h over seven, and both are
    // seven shifts' worth. If this ever stopped holding, every monthly total would still
    // look plausible and every one of them would be wrong.
    for (let hour = 6; hour <= 18; hour += 1) {
      const split = boundarySplit({
        window_start: '06:00',
        window_end: '18:00',
        handover_moment: `${String(hour).padStart(2, '0')}:00`,
      })
      expect(split.outgoing_seconds + split.incoming_seconds, `handover at ${hour}:00`).toBe(
        12 * 3600,
      )
    }
  })
})

describe('cycle definitions — a boundary weekday is a claim the schema checks (PD-59)', () => {
  const phosphateFixed = {
    scope_site_id: 'SITE-JPMC',
    // The crews span departments (seed `cycles.ts`), so site-wide — stated, not defaulted.
    scope_department_id: null,
    code: 'CY-PHOS-M',
    name_ar: 'الفوسفات — صباحي ثابت',
    cycle_length_days: 14,
    boundary_day: 7,
    anchor_date: '2026-01-04',
    shift_sequence: [
      { shift_type_id: 'SH-D12', days: 7 },
      { shift_type_id: null, days: 7 },
    ],
  }

  it('accepts Phosphate’s fortnightly cycle', () => {
    expect(createCycleSchema.safeParse(phosphateFixed).success).toBe(true)
  })

  it('accepts a 4-on/4-off cycle that claims no boundary weekday', () => {
    // GAS. Its blocks turn over on whatever day the eighth falls on, and saying so with a
    // null is different from claiming a weekday it does not keep.
    const gas = {
      ...phosphateFixed,
      code: 'CY-GAS',
      cycle_length_days: 8,
      boundary_day: null,
      shift_sequence: [
        { shift_type_id: 'SH-D12', days: 4 },
        { shift_type_id: null, days: 4 },
      ],
    }
    expect(createCycleSchema.safeParse(gas).success).toBe(true)
  })

  it('refuses a cycle that does not state its scope (Q-28)', () => {
    // Omitting the key used to default to site-wide; a form with no scope field then wrote
    // a site-wide cycle nobody chose. Site-wide is now `null`, sent on purpose.
    const { scope_department_id: _omitted, ...unscoped } = phosphateFixed
    const parsed = createCycleSchema.safeParse(unscoped)
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(['scope_department_id'])
  })

  it('keeps a department scope and an explicit site-wide scope as sent (Q-28)', () => {
    expect(createCycleSchema.parse({ ...phosphateFixed, scope_department_id: 'DEPT-MNT' }).scope_department_id).toBe('DEPT-MNT')
    expect(createCycleSchema.parse(phosphateFixed).scope_department_id).toBeNull()
  })

  it('refuses a sequence that does not cover the cycle', () => {
    const parsed = createCycleSchema.safeParse({
      ...phosphateFixed,
      shift_sequence: [
        { shift_type_id: 'SH-D12', days: 7 },
        { shift_type_id: null, days: 6 },
      ],
    })
    expect(parsed.success).toBe(false)
  })

  it('refuses a boundary weekday the segments cannot keep', () => {
    // 7 + 6 + 1: the second boundary lands six days after the anchor, so it walks around
    // the week, and «every six-hour day is a Sunday» quietly stops being true.
    const parsed = createCycleSchema.safeParse({
      ...phosphateFixed,
      shift_sequence: [
        { shift_type_id: 'SH-D12', days: 7 },
        { shift_type_id: null, days: 6 },
        { shift_type_id: 'SH-N12', days: 1 },
      ],
    })
    expect(parsed.success).toBe(false)
  })
})

describe('patternFitsDepartment — one scope rule for R-5 and R-9 (Q-28)', () => {
  it('offers a department pattern to its own department only', () => {
    const maintenance = { scope_department_id: 'DEPT-MNT' }
    expect(patternFitsDepartment(maintenance, 'DEPT-MNT')).toBe(true)
    expect(patternFitsDepartment(maintenance, 'DEPT-OPS')).toBe(false)
    expect(patternFitsDepartment(maintenance, null)).toBe(false)
  })

  it('offers a site-wide pattern to every department of the site', () => {
    const siteWide = { scope_department_id: null }
    expect(patternFitsDepartment(siteWide, 'DEPT-MNT')).toBe(true)
    expect(patternFitsDepartment(siteWide, 'DEPT-OPS')).toBe(true)
  })
})

describe('special periods — a window, half-open, with a payroll and a billing face', () => {
  const ramadan = {
    scope_kind: 'site' as const,
    scope_ref: 'SITE-JPMC',
    valid_from: '2026-02-18',
    valid_to: '2026-03-20',
    adjust_kind: 'ratio' as const,
    adjust_value: '0.75',
    name_ar: 'رمضان ٢٠٢٦',
  }

  it('accepts a window that crosses a month boundary', () => {
    const parsed = createSpecialPeriodSchema.safeParse(ramadan)
    expect(parsed.success, 'رمضان بيبلّش في منتصف شهر وبينتهي في منتصف الذي يليه').toBe(true)
  })

  it('refuses a window that ends before it starts, and a half-set billing override', () => {
    expect(createSpecialPeriodSchema.safeParse({ ...ramadan, valid_to: '2026-02-18' }).success).toBe(
      false,
    )
    expect(
      createSpecialPeriodSchema.safeParse({ ...ramadan, billing_adjust_kind: 'ratio' }).success,
    ).toBe(false)
  })
})

describe('Hours.scale — the one arithmetic a special period needs (FR-ROS-5a)', () => {
  it('turns twelve hours into nine and eight into six at 0.75', () => {
    expect(Hours.fromSeconds(12 * 3600).scale('0.75').seconds).toBe(9 * 3600)
    expect(Hours.fromSeconds(8 * 3600).scale('0.75').seconds).toBe(6 * 3600)
    // The corollary the plan states and the corpus does not: 10 → 7.5.
    expect(Hours.fromSeconds(10 * 3600).scale('0.75').seconds).toBe(7.5 * 3600)
  })

  it('truncates toward zero rather than rounding', () => {
    // One second short, never one second over — the same direction as truncate() and as
    // the customer's own TRUNC.
    expect(Hours.fromSeconds(10).scale('0.333').seconds).toBe(3)
    expect(Hours.fromSeconds(1).scale('0.9999').seconds).toBe(0)
  })
})

describe('PRD-INV-22 — المطلوب and roster_hours are different types', () => {
  it('mints each brand through its own function and keeps the seconds', () => {
    const walked = Hours.fromSeconds(168 * 3600)
    const required: RequiredHours = asRequiredHours(walked)
    const roster: RosterHours = asRosterHours(Hours.fromSeconds(208 * 3600))

    expect(required.seconds).toBe(168 * 3600)
    expect(roster.seconds).toBe(208 * 3600)
    // Cementra's `M` in May 2026: 21 × 8 h demanded of the man, 26 × 8 h demanded of the
    // pattern. Forty hours, owed or not owed depending on which word the reader had.
    expect(roster.seconds - required.seconds).toBe(40 * 3600)
  })

  it('serialises as { seconds } under both brands — the brand is erased at runtime', () => {
    expect(JSON.stringify(asRequiredHours(Hours.fromSeconds(3600)))).toBe('{"seconds":3600}')
    expect(unbrand(asRosterHours(Hours.fromSeconds(3600))).seconds).toBe(3600)
  })

  it('refuses the swap at compile time', () => {
    const required = asRequiredHours(Hours.fromSeconds(3600))
    // @ts-expect-error PRD-INV-22: roster_hours is not المطلوب, and the compiler is the
    // first of the two nets — `lint:money`'s hours-brand-cast rule is the second, and it
    // catches the only way around this line, which is a type assertion.
    const swapped: RosterHours = required
    expect(swapped.seconds).toBe(3600)
  })
})
