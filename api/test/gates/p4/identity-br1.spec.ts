import { describe, expect, it } from 'vitest'
import type { Buckets, ClassificationSourceParameters, DayInput } from '@tajwal/contracts'
import { createClassificationSourceRegistry } from '../../../src/operations/classification/index.js'

/**
 * `gate.md` §2, `gates/p4/identity-br1.spec.ts` — the four branches of spec §2.2.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationSourceRegistry()` throws
 *   `owedBy('ClassificationSourceRegistry', 'P4-T04')`; everything before it is a pure
 *   `DayInput`/`Buckets` the case builds itself, and every assertion after it documents the
 *   FUTURE `firstPass` result. No `toThrow` on the owning seam.
 * - **Reaches the writer.** The writer is `ClassificationSource.firstPass` (T04); the
 *   inputs are the SUBJECTS (a day's actual seconds and its roster cover). Nothing in the
 *   file writes a bucket.
 * - **Golden not from the SUT.** The numbers are spec §2.2's own identity — `A` and `R`
 *   minutes apart; the `A = 0` and unassigned branches are spec §2.2's own words.
 * - **Negative control is reachable.** Each branch is paired with a different roster cover
 *   (work / rest / PH-worked / PH-unworked) and the unassigned case, so an implementation
 *   that returned one branch for all of them fails at least one case.
 * - **Pins sourced.** spec §2.2 (`basic := MIN(A, roster.seconds)`, …), `PRD-INV-22`/PD-349
 *   (PH carries its scheduled seconds), INV-7 (a recorded zero-hour day).
 * - **Tenancy probe: N/A.** Pure function, no route.
 */

const HOUR = 3600

const PARAMS: ClassificationSourceParameters = {
  enabled: true,
  source: 'roster_comparison',
  standard_day_hours: null,
  checkout_bands: [],
  night_bands: [],
  regular_hours: null,
  calendar_base: 'roster_comparison',
  date_overrides: [],
  partial_hour_unit: '0.1',
  time_parsing: 'hh:mm',
  weekday_as_holiday: [],
}

function input(overrides: Partial<DayInput> & Pick<DayInput, 'actualSeconds' | 'roster'>): DayInput {
  return {
    standardDaySeconds: null,
    entryDate: '2026-05-14',
    weekday: 4,
    calendarFlags: { recognisedPublicHoliday: false },
    ...overrides,
  }
}

function bucketsOf(actualSeconds: number, roster: DayInput['roster']): Buckets {
  // RED: the factory throws `owedBy(…, 'P4-T04')` before the source is ever returned.
  const source = createClassificationSourceRegistry().forKey('roster_comparison')
  return source.firstPass(
    input({ actualSeconds, roster, calendarFlags: { recognisedPublicHoliday: roster?.kind === 'public_holiday' } }),
    PARAMS,
  )
}

describe('identity-br1 · BR-1 roster_comparison branches (spec §2.2)', () => {
  it('a work day splits at the roster: basic = MIN(A, R), overtime = MAX(A − R, 0)', () => {
    const buckets = bucketsOf(10 * HOUR, { kind: 'work', seconds: 8 * HOUR })
    expect(buckets.basic).toBe(8 * HOUR)
    expect(buckets.overtime).toBe(2 * HOUR)
    expect(buckets.restDay).toBe(0)
    expect(buckets.holiday).toBe(0)
    expect(buckets.phAllowance).toBe(0)
    expect(buckets.basic + buckets.overtime + buckets.restDay + buckets.holiday).toBe(10 * HOUR)
  })

  it('a rest cover classifies the whole day as rest-day work', () => {
    const buckets = bucketsOf(10 * HOUR, { kind: 'rest', seconds: 0 })
    expect(buckets.restDay).toBe(10 * HOUR)
    expect(buckets.basic).toBe(0)
    expect(buckets.overtime).toBe(0)
    expect(buckets.holiday).toBe(0)
  })

  it('a PH day worked classifies the whole day as holiday, no allowance', () => {
    const buckets = bucketsOf(10 * HOUR, { kind: 'public_holiday', seconds: 8 * HOUR })
    expect(buckets.holiday).toBe(10 * HOUR)
    expect(buckets.basic).toBe(0)
    expect(buckets.overtime).toBe(0)
    expect(buckets.phAllowance, 'a WORKED PH carries no allowance — spec §2.2').toBe(0)
  })

  it('an unworked PH writes the day’s own pattern seconds as ph_allowance', () => {
    const buckets = bucketsOf(0, { kind: 'public_holiday', seconds: 8 * HOUR })
    expect(buckets.holiday).toBe(0)
    expect(buckets.phAllowance, 'the unworked PH’s own scheduled seconds (spec §2.2)').toBe(8 * HOUR)
    expect(buckets.basic + buckets.overtime + buckets.restDay + buckets.holiday).toBe(0)
  })

  it('A = 0 on a work day is a recorded zero-hour day, not a missing row (INV-7)', () => {
    const buckets = bucketsOf(0, { kind: 'work', seconds: 8 * HOUR })
    expect(buckets).toEqual({ basic: 0, overtime: 0, restDay: 0, holiday: 0, phAllowance: 0 })
  })

  it('an unassigned day with no standard day is rest-day work (spec §2.2, BR-20 not applied)', () => {
    const buckets = bucketsOf(6 * HOUR, null)
    expect(buckets.restDay).toBe(6 * HOUR)
    expect(buckets.basic).toBe(0)
    expect(buckets.overtime).toBe(0)
  })
})
