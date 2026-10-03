import { describe, expect, it } from 'vitest'
import {
  createHolidayAllowanceCalculator,
  createRestEntitlementCalculator,
} from '../../../src/money/payroll/index.js'
import type {
  ContractDayInput,
  HolidayAllowanceInput,
  RestEntitlementInput,
} from '../../../src/money/payroll/index.js'

/**
 * T07 — the rest-entitlement and holiday-allowance calculators over HAND-BUILT values.
 *
 * NO DATABASE. Every `ContractDayInput` below is constructed by `buildMonth` and the two
 * calculators are called directly; no fixture writes a row and nothing is read back. The
 * proof that T05's run persists these results is the gate/case specs, which stay red on
 * T05's `owedBy` until the run lands. This file is the calculator's own proof.
 *
 * THE ARITHMETIC IS WRITTEN OUT. Each expectation carries the computation it asserts
 * (PRD §4.5 / spec §2.5 are the source of the literals: `[6,6,6,6,2] = 26` available,
 * `8 × 31 = 248` nominal, `208` PH-inclusive roster, `gap 40`, `25 ÷ 26 = 0.961538`,
 * `138461` seconds, the hire-20-May `gap 16`, the 12 h/14-day `available 14`).
 *
 * ENTITLED SECONDS ARE THE FLOOR OF `gap × worked ÷ available`, computed from the
 * FULL-precision ratio — `144000 × 25 ÷ 26 = 138461.538…` ⇒ `138461`. That integer is
 * what migration 0505 stores. The MONEY is NOT computed from it: the pricer multiplies
 * the salary by the SUM of hours including the exact `gap × ratio` (PRD §4.5's
 * 576.9230, not the 576.9229 a truncated 38.4615 would give). This spec pins the
 * integer; the golden gate spec pins the money.
 *
 * THE HOLIDAY `attended_days_in_window` READING is the period's attended non-PH days
 * (see the calculator's header). E11's case 1 (4 attended days at cutoff 3) and case 3
 * (a worked PH day expected to contribute) contradict this and E2; PD-190's report is
 * in the task's structured output. The `denial_cutoff` cases below therefore construct
 * 2 vs 3 attended days explicitly.
 */

const HOUR = 3600
const MAY = '2026-05'
const FRIDAYS = [1, 8, 15, 22, 29] as const
const ALL_DAYS = Array.from({ length: 31 }, (_, index) => index + 1)
const MAY_WORK_DAYS = ALL_DAYS.filter((day) => !FRIDAYS.includes(day as (typeof FRIDAYS)[number]))

/** ISO weekday: 1 May 2026 is a Friday (ISO 5). */
function isoWeekday(day: number): number {
  return ((day - 1 + 4) % 7) + 1
}

function dateOf(day: number): string {
  return `${MAY}-${String(day).padStart(2, '0')}`
}

type LeaveFlag = { leaveTypeCode: string; countsTowardRestWeek: boolean }

type MonthOptions = {
  /** Pattern hours per work day (default 8). */
  patternHours?: number
  /** Days that are `rest` (patternSeconds null). */
  restDays?: readonly number[]
  /** Days that are `public_holiday` unless `rest`. */
  phDays?: readonly number[]
  /** Days with a record on a work/PH day. */
  workedDays?: readonly number[]
  /** Per-day override of the recorded seconds (a partial day). */
  partialSeconds?: Readonly<Record<number, number>>
  /** Approved leave covering a day. */
  leave?: Readonly<Record<number, LeaveFlag>>
  /** Days the contract was live (default all 31). */
  employedDays?: readonly number[]
  /** Rest-kind days that nevertheless carry a record — a worked Friday (FR-FRI-6). */
  restWorkedDays?: readonly number[]
}

/** A whole May 2026 of `ContractDayInput`, exactly as the run would hand it in. */
function buildMonth(options: MonthOptions = {}): ContractDayInput[] {
  const patternHours = options.patternHours ?? 8
  const rest = new Set(options.restDays ?? [])
  const ph = new Set(options.phDays ?? [])
  const worked = new Set([...(options.workedDays ?? []), ...(options.restWorkedDays ?? [])])
  const partial = options.partialSeconds ?? {}
  const leave = options.leave ?? {}
  const employed = new Set(options.employedDays ?? ALL_DAYS)

  return ALL_DAYS.map((day) => {
    const isRest = rest.has(day)
    const isPublicHoliday = !isRest && ph.has(day)
    const rosterDayKind: ContractDayInput['rosterDayKind'] = isRest
      ? 'rest'
      : isPublicHoliday
        ? 'public_holiday'
        : 'work'
    const patternSeconds = isRest ? null : patternHours * HOUR
    const isWorked = worked.has(day)
    const override = partial[day]
    // A worked PH or rest day carries `holiday`/`rest_day` hours, never `basic` (phase-4
    // roster-comparison); only a worked `work` day has basic. `qualifying_day =
    // any_basic_hours` (DD-3) therefore reads false on the PH/rest records.
    const basicSeconds = isWorked && rosterDayKind === 'work' ? (override ?? patternSeconds ?? 0) : 0
    // The record's own seconds. A rest day has no pattern seconds but a worked Friday
    // still records `hoursPerDay` (the override is the day's pattern hours).
    const actualSeconds = isWorked ? (override ?? patternHours * HOUR) : 0
    return {
      date: dateOf(day),
      isoWeekday: isoWeekday(day),
      rosterDayKind,
      patternSeconds,
      hasRecord: isWorked,
      basicSeconds,
      actualSeconds,
      qualifiesAsWorkedDay: basicSeconds > 0,
      approvedLeave: leave[day] ?? null,
      employed: employed.has(day),
      // PD-562 follow-up: this unit spec exercises T07's pure arithmetic, not the
      // multi-window grouping — a single, unnamed governing set for every day.
      ruleSetId: 'RS-REST-HOLIDAY-UNIT',
    }
  })
}

function rosterSecondsOf(days: readonly ContractDayInput[]): number {
  return days
    .filter(
      (day) =>
        day.employed &&
        (day.rosterDayKind === 'work' || day.rosterDayKind === 'public_holiday'),
    )
    .reduce((sum, day) => sum + (day.patternSeconds ?? 0), 0)
}

const REST_PARAMS: Record<string, unknown> = {
  enabled: true,
  min_qualifying_days: 0,
  weighting: 'weekly',
  partial_week_handling: 'weighted',
  nominal_day_hours: 8,
}

const HOLIDAY_PARAMS: Record<string, unknown> = {
  enabled: true,
  bonus_multiplier: '1.0000',
  source: 'roster_hours_of_day',
  fixed_hours_per_day: 8,
  denial_cutoff: 0,
  requires_continuity: true,
}

function restInput(
  days: readonly ContractDayInput[],
  parameters: Record<string, unknown> = REST_PARAMS,
  overrides: Partial<RestEntitlementInput> = {},
): RestEntitlementInput {
  return {
    employmentContractId: 'CONTRACT-T07',
    personId: 'PERSON-T07',
    periodRef: MAY,
    attendanceType: 'شهري',
    calendarDays: 31,
    employedDays: days.filter((day) => day.employed).length,
    rosterSeconds: rosterSecondsOf(days),
    days: [...days],
    parameters,
    ruleId: null,
    ...overrides,
  }
}

function holidayInput(
  days: readonly ContractDayInput[],
  parameters: Record<string, unknown> = HOLIDAY_PARAMS,
  overrides: Partial<HolidayAllowanceInput> = {},
): HolidayAllowanceInput {
  return {
    employmentContractId: 'CONTRACT-T07',
    periodRef: MAY,
    attendanceType: 'شهري',
    days: [...days],
    parameters,
    ruleId: null,
    ...overrides,
  }
}

const rest = () => createRestEntitlementCalculator()
const holiday = () => createHolidayAllowanceCalculator()

describe('rest_proration · §2.5 the May 2026 weighted example', () => {
  it('absence in week 1 ⇒ gap 40 h, ratio 25/26, entitled 138461 s (floor)', () => {
    // May 2026 begins on a Friday ⇒ Sat–Thu weeks [6,6,6,6,2] = 26 available days;
    // 26 × 8 h = 208 roster; nominal 8 × 31 = 248; gap = 248 − 208 = 40.
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 3),
    })
    const result = rest().compute(restInput(days))

    expect(result.employedDays).toBe(31)
    expect(result.rosterSeconds).toBe(208 * HOUR)
    expect(result.unclampedGapSeconds).toBe(40 * HOUR)
    expect(result.gapSeconds).toBe(40 * HOUR)
    expect(result.nominalDaySeconds).toBe(8 * HOUR)
    expect(result.prorationKind).toBe('weekly')
    expect(result.weeks).toEqual([
      { worked: 5, available: 6 },
      { worked: 6, available: 6 },
      { worked: 6, available: 6 },
      { worked: 6, available: 6 },
      { worked: 2, available: 2 },
    ])
    // Σworked 25 ÷ Σavailable 26 = 0.961538…, stored at 12 dp ROUND_DOWN.
    expect(result.completionRatio).toBe('0.961538461538')
    // 144000 × 25 ÷ 26 = 138461.538… ⇒ FLOOR 138461 (the stored integer; the money is
    // the pricer's full-precision ratio, never this floor).
    expect(result.entitledSeconds).toBe(138461)
    expect(result.flags).toEqual([])
    expect(result.traceDetail.employed_days).toBe(31)
    expect(result.traceDetail.roster_hours).toBe('208')
    expect(result.traceDetail.roster_hours_note).toBe(
      'PH-inclusive pattern hours; NOT المطلوب (PRD-INV-22)',
    )
    expect(result.traceDetail.gap).toBe('MAX(0, 8 × 31 − 208) = 40')
    expect(result.traceDetail.proration).toBe('weekly (Sat–Thu), weighted by available days')
    expect(result.traceDetail.min_qualifying_days).toBe(0)
    expect(result.traceDetail.ratio).toBe('Σworked ÷ Σavailable = 25 ÷ 26 = 0.961538')
    expect(result.traceDetail.from).toBe('BR-6a weekly proration: gap 40h × ratio 0.961538')
  })

  it('absence in the 2-day stub week 5 ⇒ the SAME entitled seconds (weighted)', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 30),
    })
    const result = rest().compute(restInput(days))

    expect(result.weeks.at(-1)).toEqual({ worked: 1, available: 2 })
    expect(result.completionRatio, '25 ÷ 26 wherever the absence fell').toBe('0.961538461538')
    expect(result.entitledSeconds).toBe(138461)
  })

  it('perfect attendance ⇒ ratio 1 and entitled = gap = 40 h (BR-7)', () => {
    const days = buildMonth({ restDays: FRIDAYS, workedDays: MAY_WORK_DAYS })
    const result = rest().compute(restInput(days))

    expect(result.weeks).toEqual([
      { worked: 6, available: 6 },
      { worked: 6, available: 6 },
      { worked: 6, available: 6 },
      { worked: 6, available: 6 },
      { worked: 2, available: 2 },
    ])
    expect(result.completionRatio).toBe('1')
    expect(result.entitledSeconds).toBe(40 * HOUR)
  })
})

describe('rest_proration · employment scoping, PH-inclusive roster and the input counts', () => {
  it('hired 20 May: employed 12, roster 80 h, gap 16 h (v1.1 correction 1)', () => {
    // 20–31 May on a Friday-rest 8 h pattern: 20,21,23,24,25,26,27,28,30,31 = 10 days
    // × 8 h = 80 h. employed_days = 12. gap = MAX(0, 8 × 12 − 80) = 16 h.
    const workDaysFrom20 = [20, 21, 23, 24, 25, 26, 27, 28, 30, 31]
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: workDaysFrom20,
      employedDays: ALL_DAYS.filter((day) => day >= 20),
    })
    const result = rest().compute(restInput(days))

    expect(result.employedDays).toBe(12)
    expect(result.rosterSeconds).toBe(80 * HOUR)
    expect(result.gapSeconds).toBe(16 * HOUR)
    expect(result.completionRatio).toBe('1')
    expect(result.entitledSeconds).toBe(16 * HOUR)
    // The new hire's first (partial) week is still full: 20,21 worked of 20,21 available.
    expect(result.weeks[0]).toEqual({ worked: 2, available: 2 })
  })

  it('12 h monthly, 14 pattern days: available is the pattern (14), not the calendar (26)', () => {
    // The 14 work days are 3–7, 10–14 and 17–20; the other 17 dates are rest.
    const pattern12Rest = [1, 2, 8, 9, 15, 16, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31]
    const pattern12Work = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 17, 18, 19, 20]
    const days = buildMonth({
      patternHours: 12,
      restDays: pattern12Rest,
      workedDays: pattern12Work,
    })
    const result = rest().compute(restInput(days))

    expect(result.rosterSeconds).toBe(168 * HOUR)
    expect(result.gapSeconds).toBe(80 * HOUR)
    expect(result.weeks.reduce((sum, week) => sum + week.available, 0)).toBe(14)
    expect(result.completionRatio).toBe('1')
    expect(result.entitledSeconds).toBe(80 * HOUR)
  })

  it('throws when the handed employedDays disagrees with the days', () => {
    const days = buildMonth({ restDays: FRIDAYS, workedDays: MAY_WORK_DAYS })
    const input = restInput(days)
    expect(() => rest().compute({ ...input, employedDays: input.employedDays + 1 })).toThrow(
      /employedDays 32 disagrees with the 31 employed days/,
    )
  })

  it('throws when the handed rosterSeconds disagrees with the PH-inclusive pattern sum', () => {
    const days = buildMonth({ restDays: FRIDAYS, workedDays: MAY_WORK_DAYS })
    const input = restInput(days)
    expect(() => rest().compute({ ...input, rosterSeconds: input.rosterSeconds + 1 })).toThrow(
      /rosterSeconds 748801 disagrees with the 748800/,
    )
    expect(() => rest().compute({ ...input, rosterSeconds: input.rosterSeconds + 1 })).toThrow(
      /PH-inclusive projection \(INV-22\)/,
    )
  })
})

describe('rest_proration · the gap floor and the nominal halt', () => {
  it('negative gap: 16 h pattern, 256 h roster ⇒ unclamped −8 h, gap 0, flags', () => {
    // 16 work days × 16 h = 256 h over 31 employed days; nominal 8 × 31 = 248 ⇒ −8 h.
    const work16 = [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19]
    const rest15 = ALL_DAYS.filter((day) => !work16.includes(day))
    const days = buildMonth({ patternHours: 16, restDays: rest15, workedDays: work16 })
    const result = rest().compute(restInput(days))

    expect(result.rosterSeconds).toBe(256 * HOUR)
    expect(result.unclampedGapSeconds).toBe(-8 * HOUR)
    expect(result.gapSeconds).toBe(0)
    expect(result.entitledSeconds).toBe(0)
    expect(result.completionRatio).toBe('0')
    expect(result.weeks).toEqual([])
    // Spec §2.5 queues BOTH: the un-clamped-gap test sits under the halt line and fires
    // on the same arithmetic (roster > nominal × employed).
    expect(result.flags).toContain('negative_rest_gap')
    expect(result.flags).toContain('roster_exceeds_nominal')
  })

  it('roster_exceeds_nominal: 12 h pattern over 21 work days ⇒ no entitlement', () => {
    // 21 × 12 h = 252 h > 8 × 31 = 248 h — the monthly model is wrong for this contract.
    const work21 = [
      2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25,
    ]
    const rest10 = ALL_DAYS.filter((day) => !work21.includes(day))
    const days = buildMonth({ patternHours: 12, restDays: rest10, workedDays: work21 })
    const result = rest().compute(restInput(days))

    expect(result.flags).toContain('roster_exceeds_nominal')
    expect(result.gapSeconds).toBe(0)
    expect(result.entitledSeconds).toBe(0)
    expect(result.completionRatio).toBe('0')
    expect(result.weeks).toEqual([])
  })
})

describe('rest_proration · min_qualifying_days and the proration kinds', () => {
  it('min_qualifying_days = 3 zeroes a short week but keeps its available days', () => {
    // Week 1 works only 2,3 (2 < 3) ⇒ worked 0, available 6 (weighted). The 2-day stub
    // (30,31) also falls below 3 ⇒ worked 0, available 2 — exactly E5's shape.
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: [2, 3, ...MAY_WORK_DAYS.filter((day) => day >= 9)],
    })
    const result = rest().compute(
      restInput(days, { ...REST_PARAMS, min_qualifying_days: 3 }),
    )

    expect(result.minQualifyingDays).toBe(3)
    expect(result.weeks[0]).toEqual({ worked: 0, available: 6 })
    expect(result.weeks.at(-1)).toEqual({ worked: 0, available: 2 })
    // Σworked = 6+6+6 = 18, Σavailable = 6+6+6+6+2 = 26.
    expect(result.traceDetail.ratio).toBe('Σworked ÷ Σavailable = 18 ÷ 26 = 0.692307')
  })

  it("partial_week_handling = 'excluded' drops the short week wholesale", () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: [2, 3, ...MAY_WORK_DAYS.filter((day) => day >= 9)],
    })
    const result = rest().compute(
      restInput(days, {
        ...REST_PARAMS,
        min_qualifying_days: 3,
        partial_week_handling: 'excluded',
      }),
    )

    // Week 1 (2/6) and the stub (2/2) both drop out of BOTH sums: 18 ÷ 18 = 1.
    expect(result.weeks).toHaveLength(3)
    expect(result.weeks.reduce((sum, week) => sum + week.available, 0)).toBe(18)
    expect(result.completionRatio).toBe('1')
  })

  it('monthly: worked days ÷ pattern days, no weeks (Maint’s practice)', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 3),
    })
    const result = rest().compute(restInput(days, { ...REST_PARAMS, weighting: 'monthly' }))

    expect(result.prorationKind).toBe('monthly')
    expect(result.weeks).toEqual([])
    expect(result.completionRatio).toBe('0.961538461538') // 25 ÷ 26
    expect(result.entitledSeconds).toBe(138461)
    expect(result.traceDetail.ratio).toBe('worked days ÷ pattern days = 25 ÷ 26 = 0.961538')
  })

  it('none: ratio 1 ⇒ entitled = the whole gap', () => {
    const days = buildMonth({ restDays: FRIDAYS, workedDays: MAY_WORK_DAYS })
    const result = rest().compute(restInput(days, { ...REST_PARAMS, weighting: 'none' }))

    expect(result.prorationKind).toBe('none')
    expect(result.completionRatio).toBe('1')
    expect(result.weeks).toEqual([])
    expect(result.entitledSeconds).toBe(40 * HOUR)
  })
})

/**
 * PD-673 R13/OD-7, owner ruling 3 Oct 2026 (study, last appendix item 4): a fixed-pay EXEMPT
 * contract bills its rest entitlement IN FULL, unprorated — «as if the month were fully
 * worked». The mode is EXPLICIT and belongs to the caller, not to the rule: `weighting:
 * 'none'` above reaches the same ratio by a different route (the SITE chose no proration),
 * whereas here the site still has a `rest_proration` rule and the exempt contract still has no
 * attendance, so the rule's own proration is skipped for this one caller.
 *
 * WHY IT MUST BE EXPLICIT: `Σworked` is 0 by construction for an exempt contract (R9 — no
 * records, leave is the only other worked signal), so EVERY weighting — weekly, monthly, none —
 * answers 0 for a contract whose roster may be fully rested. A price of 0 is not a rest charge.
 *
 * THE THREE FACTS THIS FILE PINS:
 *   1. no records + the default mode ⇒ 0 (the attendance-relative answer, unchanged, and the
 *      reason the mode exists at all);
 *   2. no records + `unprorated` ⇒ the FULL gap, 40 h — never a constant, the gap the same
 *      rule computes from the same roster;
 *   3. an attendance-based month + the default mode ⇒ STILL PRORATED (127 384 s, not 144 000),
 *      so nothing about ordinary payroll moved.
 */
describe('rest_proration · PD-673 R13 exempt mode: full rostered rest, unprorated', () => {
  /** An exempt roster: the same month, rest days, and NO attendance at all (R9). */
  const exemptDays = buildMonth({ restDays: FRIDAYS })

  it('no attendance + the default mode is still 0 — the attendance-relative answer, untouched', () => {
    const result = rest().compute(restInput(exemptDays))

    expect(
      result.entitledSeconds,
      'with no records `Σworked` is 0, so the rule prorates to nothing. This is the pre-existing ' +
        'behaviour and it must NOT change: it is the whole reason the mode has to be asked for ' +
        'explicitly rather than becoming the default',
    ).toBe(0)
    expect(result.gapSeconds, 'the gap is still computed — only the division is skipped').toBe(40 * HOUR)
  })

  it('no attendance + unprorated ⇒ the FULL gap, from the rule and the roster, not a constant', () => {
    const result = rest().compute(restInput(exemptDays, REST_PARAMS, { proration: 'unprorated' }))

    expect(result.gapSeconds, '8 × 31 = 248 nominal − 26 × 8 = 208 roster = gap 40 h').toBe(40 * HOUR)
    expect(
      result.entitledSeconds,
      'the month is billed as fully worked, so the entitlement is the whole gap',
    ).toBe(40 * HOUR)
    expect(result.completionRatio).toBe('1')
    expect(
      result.entitledRational,
      '1 ÷ 1 rather than null, so the pricer keeps its ONE exact division (PD-380) instead of ' +
        'decaying the gap through a decimal',
    ).toEqual({ gapSeconds: 40 * HOUR, workedSum: 1, availableSum: 1 })
    expect(
      result.traceDetail.from,
      'the trace names the mode rather than claiming a weekly proration ran at ratio 1',
    ).toContain('PD-673 R13 exempt rest')
  })

  it('an ATTENDANCE-BASED month on the same rule is still prorated, not full', () => {
    // Three unworked work days (4–6 May) out of 26 available: 23 ÷ 26.
    const attendedDays = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 4 && day !== 5 && day !== 6),
    })
    const byAttendance = rest().compute(restInput(attendedDays))
    const unprorated = rest().compute(
      restInput(attendedDays, REST_PARAMS, { proration: 'unprorated' }),
    )

    expect(
      byAttendance.entitledSeconds,
      '144000 × 23 ÷ 26 = 127384.615… ⇒ 127384 (floor) — ordinary payroll is UNCHANGED',
    ).toBe(127_384)
    expect(
      unprorated.entitledSeconds,
      'the same roster and the same rule, priced as fully worked instead',
    ).toBe(40 * HOUR)
    expect(
      unprorated.entitledSeconds,
      'the mode is the ONLY difference: same days, same parameters, different answer',
    ).not.toBe(byAttendance.entitledSeconds)
  })
})

describe('rest_proration · leave, a worked Friday, and the attendance-type gate', () => {
  it('an approved annual leave day counts as worked (FR-FRI-12)', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 3),
      leave: { 3: { leaveTypeCode: 'ANNUAL', countsTowardRestWeek: true } },
    })
    const result = rest().compute(restInput(days))
    expect(result.weeks[0]).toEqual({ worked: 6, available: 6 })
    expect(result.entitledSeconds).toBe(40 * HOUR) // ratio 1
  })

  it('an unpaid leave day does NOT count as worked (FR-FRI-12, unpaid ✗)', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 3),
      leave: { 3: { leaveTypeCode: 'UNPAID', countsTowardRestWeek: false } },
    })
    const result = rest().compute(restInput(days))
    expect(result.weeks[0]).toEqual({ worked: 5, available: 6 })
    expect(result.entitledSeconds).toBe(138461) // Σworked 25 ÷ 26
  })

  it('a worked Friday stacks: it counts toward worked, never toward available (FR-FRI-6)', () => {
    // Miss Thursday 7 but work Friday 8 (a rest day). The week that started Saturday 2
    // May takes the Friday's worked: 6 worked of 6 available ⇒ full ratio.
    const days = buildMonth({
      restDays: FRIDAYS,
      workedDays: MAY_WORK_DAYS.filter((day) => day !== 7),
      restWorkedDays: [8],
    })
    const result = rest().compute(restInput(days))
    expect(result.weeks[0]).toEqual({ worked: 6, available: 6 })
    expect(result.completionRatio).toBe('1')

    const friday = days.find((day) => day.date === '2026-05-08')
    expect(friday?.rosterDayKind).toBe('rest')
    expect(friday?.patternSeconds).toBeNull()
    expect(friday?.basicSeconds).toBe(0)
    expect(friday?.actualSeconds).toBe(8 * HOUR)
  })

  it('non-monthly attendance receives nothing (BR-23)', () => {
    const days = buildMonth({ restDays: FRIDAYS, workedDays: MAY_WORK_DAYS })
    for (const attendanceType of ['شفتات', 'يوميات', 'مقطوع'] as const) {
      const result = rest().compute(restInput(days, REST_PARAMS, { attendanceType }))
      expect(result.entitledSeconds).toBe(0)
      expect(result.prorationKind).toBe('none')
      expect(result.completionRatio).toBe('1')
      expect(result.flags).toEqual([])
      expect(result.weeks).toEqual([])
    }
  })

  it('a disabled template receives nothing', () => {
    const days = buildMonth({ restDays: FRIDAYS, workedDays: MAY_WORK_DAYS })
    const result = rest().compute(restInput(days, { ...REST_PARAMS, enabled: false }))
    expect(result.entitledSeconds).toBe(0)
    expect(result.completionRatio).toBe('1')
    expect(result.flags).toEqual([])
  })
})

describe('holiday_allowance · continuity, the denial cutoff and the PH algebra', () => {
  const PH_BLOCK = [25, 26, 27, 28, 29, 30] // 29 is a rest Friday in the pattern (PD-66)
  const BEFORE = [20, 21, 22]
  const AFTER = [31]

  it('attended before and after ⇒ Σ the unworked PH days’ own hours', () => {
    // The pattern’s PH days are 25,26,27,28,30 (29 stays rest); 5 non-rest PH days × 8 h.
    const days = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [...BEFORE, ...AFTER],
    })
    const result = holiday().compute(holidayInput(days))

    expect(result.publicHolidayDates).toEqual([
      '2026-05-25',
      '2026-05-26',
      '2026-05-27',
      '2026-05-28',
      '2026-05-30',
    ])
    expect(result.attendedBefore).toBe(true)
    expect(result.attendedAfter).toBe(true)
    expect(result.denied).toBeNull()
    expect(result.allowanceSeconds).toBe(5 * 8 * HOUR)
    expect(result.traceDetail.denial_cutoff).toBe(0)
    expect(result.traceDetail.source).toBe('roster_hours_of_day')
  })

  it('nothing after the block ⇒ discontinuity forfeits the whole allowance (E3)', () => {
    const days = buildMonth({ restDays: FRIDAYS, phDays: PH_BLOCK, workedDays: [...BEFORE] })
    const result = holiday().compute(holidayInput(days))

    expect(result.attendedAfter).toBe(false)
    expect(result.denied).toBe('discontinuity')
    expect(result.allowanceSeconds).toBe(0)
  })

  it('denial_cutoff 3: 2 attended days denied, 3 paid (BR-22)', () => {
    const params = { ...HOLIDAY_PARAMS, denial_cutoff: 3 }
    const twoDays = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [20, 31], // one before, one after — continuity holds, the window is short
    })
    const denied = holiday().compute(holidayInput(twoDays, params))
    expect(denied.attendedDaysInWindow).toBe(2)
    expect(denied.denied).toBe('denial_cutoff')
    expect(denied.allowanceSeconds).toBe(0)

    const threeDays = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [20, 21, 31],
    })
    const paid = holiday().compute(holidayInput(threeDays, params))
    expect(paid.attendedDaysInWindow).toBe(3)
    expect(paid.denied).toBeNull()
    expect(paid.allowanceSeconds).toBe(5 * 8 * HOUR)
  })

  it('fixed_hours_per_day and none sources', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [...BEFORE, ...AFTER],
    })
    const fixed = holiday().compute(
      holidayInput(days, { ...HOLIDAY_PARAMS, source: 'fixed_hours_per_day', fixed_hours_per_day: 6 }),
    )
    expect(fixed.allowanceSeconds).toBe(5 * 6 * HOUR)

    const none = holiday().compute(holidayInput(days, { ...HOLIDAY_PARAMS, source: 'none' }))
    expect(none.allowanceSeconds).toBe(0)
  })

  it('a rest day among the PH dates stays rest and is NOT an unworked PH day (PD-66)', () => {
    // E7: PH 26–30 on a Friday-rest pattern ⇒ 29 is rest; the allowance is 26,27,28,30.
    const days = buildMonth({
      restDays: FRIDAYS,
      phDays: [26, 27, 28, 29, 30],
      workedDays: [...BEFORE, ...AFTER],
    })
    const result = holiday().compute(holidayInput(days))

    expect(result.publicHolidayDates).toEqual([
      '2026-05-26',
      '2026-05-27',
      '2026-05-28',
      '2026-05-30',
    ])
    expect(result.publicHolidayDates).not.toContain('2026-05-29')
    expect(result.allowanceSeconds).toBe(4 * 8 * HOUR) // never 40 h — no double-dip
  })

  it('a worked PH day contributes its own hours — allowance ×1 plus holiday_work ×1.5 (E2’s stacking)', () => {
    // 25–30 with 29 rest; 26 is worked (8 h). EVERY PH pattern day counts (owner ruling,
    // 27 Sep 2026): 25,26,27,28,30 = 5 × 8 h = 40 h. The 8 h worked on 26 are ALSO priced
    // on holiday_work at ×1.5 — paid twice by design, never once.
    const days = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [...BEFORE, ...AFTER, 26],
    })
    const result = holiday().compute(holidayInput(days))

    const workedHoliday = days.find((day) => day.date === '2026-05-26')
    expect(workedHoliday?.rosterDayKind).toBe('public_holiday')
    expect(workedHoliday?.basicSeconds).toBe(0)
    expect(workedHoliday?.actualSeconds).toBe(8 * HOUR)
    expect(result.publicHolidayDates).toHaveLength(5)
    expect(result.allowanceSeconds).toBe(5 * 8 * HOUR)
  })

  it('non-monthly attendance receives nothing and denies nothing (BR-23, E12)', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [...BEFORE, ...AFTER],
    })
    for (const attendanceType of ['شفتات', 'يوميات', 'مقطوع'] as const) {
      const result = holiday().compute(holidayInput(days, HOLIDAY_PARAMS, { attendanceType }))
      expect(result.allowanceSeconds).toBe(0)
      expect(result.publicHolidayDates).toEqual([])
      expect(result.denied).toBeNull()
      expect(result.attendedBefore).toBe(false)
      expect(result.attendedAfter).toBe(false)
    }
  })

  it('a disabled template receives nothing', () => {
    const days = buildMonth({
      restDays: FRIDAYS,
      phDays: PH_BLOCK,
      workedDays: [...BEFORE, ...AFTER],
    })
    const result = holiday().compute(holidayInput(days, { ...HOLIDAY_PARAMS, enabled: false }))
    expect(result.allowanceSeconds).toBe(0)
    expect(result.denied).toBeNull()
  })
})
