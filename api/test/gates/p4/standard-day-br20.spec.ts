import { describe, expect, it } from 'vitest'
import type { Buckets, ClassificationSourceParameters, DayInput } from '@tajwal/contracts'
import { createClassificationSourceRegistry } from '../../../src/operations/classification/index.js'
import { STANDARD_DAY_COHORT } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `gates/p4/standard-day-br20.spec.ts` — BR-20's declared standard day.
 *
 *   > the 40-row shutdown slice with no assignments and `standard_day_hours = 12`: a 14 h
 *   > day ⇒ basic 12 h, overtime 2 h, `standard_day_applied = true`; with the parameter null
 *   > the same day is 14 h rest-day work.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationSourceRegistry()` throws
 *   `owedBy(…, 'P4-T04')`; every branch below is built from the authored fixture.
 * - **Reaches the writer.** T04's `firstPass`; the fixture supplies only the DAY SHAPE
 *   (the subject), never a bucket.
 * - **Golden not from the SUT.** `api/test/fixtures/p4/standard-day-cohort.json` is the
 *   source: `expected.with_standard_day.per_person` and `.without_standard_day.per_person`,
 *   and `cohort.standard_day_hours = 12`.
 * - **Negative control is reachable.** The same 14 h day is run with the parameter null and
 *   with it set, so a source that ignored the parameter fails the second case.
 * - **Pins sourced.** spec §2.5 (the parameter), spec §2.2 (the standard-day branch),
 *   PD-346 (an explicit null is a filled value for this parameter only).
 * - **Tenancy probe: N/A.** Pure function.
 *
 * The profile-completeness warning for the مقطوع cohort without the parameter is phase-0's
 * cross-kind assertion (spec §3, PD-346) and is exercised by D6/P4-T13, not by this seam.
 */

const HOUR = 3600

const WITH_STANDARD_DAY: ClassificationSourceParameters = {
  enabled: true,
  source: 'roster_comparison',
  standard_day_hours: '12.0000',
  checkout_bands: [],
  night_bands: [],
  regular_hours: null,
  calendar_base: 'roster_comparison',
  date_overrides: [],
  partial_hour_unit: '0.1',
  time_parsing: 'hh:mm',
  weekday_as_holiday: [],
}

const WITHOUT_STANDARD_DAY: ClassificationSourceParameters = {
  ...WITH_STANDARD_DAY,
  standard_day_hours: null,
}

/** The fixture's first day: 2026-08-01 is the 14 h day; the rest of the month is 12 h. */
const FIRST_DAY_HOURS = STANDARD_DAY_COHORT.rows[0]!.days['2026-08-01']
if (FIRST_DAY_HOURS !== 14) {
  throw new Error(`standard-day-cohort's first day is ${FIRST_DAY_HOURS} h, expected 14`)
}
const FOURTEEN_HOURS = FIRST_DAY_HOURS * HOUR

function dayInput(standardDaySeconds: number | null): DayInput {
  return {
    actualSeconds: FOURTEEN_HOURS,
    roster: null,
    standardDaySeconds,
    entryDate: '2026-08-01',
    weekday: 6,
    calendarFlags: { recognisedPublicHoliday: false },
  }
}

function firstPass(params: ClassificationSourceParameters): Buckets {
  // RED: the factory throws `owedBy(…, 'P4-T04')` here.
  const source = createClassificationSourceRegistry().forKey('roster_comparison')
  return source.firstPass(dayInput(params.standard_day_hours === null ? null : 12 * HOUR), params)
}

describe('standard-day-br20 · the declared standard Day (BR-20, spec §2.5)', () => {
  it('pins the fixture’s standard day at 12 h and its 14 h first day', () => {
    expect(STANDARD_DAY_COHORT.cohort.standard_day_hours).toBe(12)
    expect(STANDARD_DAY_COHORT.expected.with_standard_day.per_person).toEqual({
      basic_hours: 324,
      overtime_hours: 2,
      rest_day_hours: 0,
      standard_day_applied: true,
    })
  })

  it('a 14 h day with standard_day_hours = 12 is basic 12 / overtime 2', () => {
    const buckets = firstPass(WITH_STANDARD_DAY)
    expect(buckets.basic).toBe(12 * HOUR)
    expect(buckets.overtime).toBe(2 * HOUR)
    expect(buckets.restDay).toBe(0)
    expect(buckets.holiday).toBe(0)
    expect(buckets.basic + buckets.overtime + buckets.restDay + buckets.holiday).toBe(14 * HOUR)
  })

  it('the same day with the parameter null is 14 h rest-day work', () => {
    const buckets = firstPass(WITHOUT_STANDARD_DAY)
    expect(buckets.restDay).toBe(14 * HOUR)
    expect(buckets.basic).toBe(0)
    expect(buckets.overtime).toBe(0)
  })
})
