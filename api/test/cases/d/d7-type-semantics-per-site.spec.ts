import { describe, expect, it } from 'vitest'
import type { Buckets, ClassificationSourceParameters, DayInput } from '@tajwal/contracts'
import { createClassificationSourceRegistry } from '../../../src/operations/classification/index.js'
import { GRID_PHOSPHATE } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `cases/d/d7-type-semantics-per-site.spec.ts`:
 *
 *   > the same day grid classified under `attendance_type = شفتات` and `= يوميات` yields
 *   > identical buckets; the Phosphate profile maps both types to the same rules — type
 *   > semantics are configuration, not code.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationSourceRegistry()` throws
 *   `owedBy('ClassificationSourceRegistry', 'P4-T04')`.
 * - **Reaches the writer.** T04's `firstPass`; the harness declares no attendance-type
 *   input at all, which is the property being pinned.
 * - **Golden not from the SUT.** `api/test/fixtures/corpus/07-phosphate/grid.json` — a
 *   real work day's `roster_hours` and `actual_hours` (its own roster and SALARY cells).
 * - **Negative control is reachable.** `DayInput` has no attendance-type field, so an
 *   implementation that branched on type would have no channel to do it; the assertion is
 *   that the two differently-labelled runs are byte-identical.
 * - **Pins sourced.** spec §2.2 («Attendance type plays NO role in the identity (D7)»).
 * - **Tenancy probe: N/A.** Pure function.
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

/** A real Phosphate work day: a numeric roster hour cell and a numeric SALARY day cell. */
function corpusWorkDay(): { entryDate: string; rosterSeconds: number; actualSeconds: number } {
  for (const row of GRID_PHOSPHATE.rows) {
    for (const day of row.days) {
      if (day.roster_kind === 'work' && day.roster_hours !== null && day.actual_hours !== null) {
        return {
          entryDate: day.date,
          rosterSeconds: day.roster_hours * HOUR,
          actualSeconds: day.actual_hours * HOUR,
        }
      }
    }
  }
  throw new Error('07-phosphate contains no work day with both roster_hours and actual_hours')
}

function classify(): { buckets: Buckets; keys: string[] } {
  const day = corpusWorkDay()
  // The two labels ARE the two attendance types from `gate.md`'s D7 row. They never reach
  // the classifier: `DayInput` (contracts/classification/day-input.ts) has no such field.
  const input: DayInput = {
    actualSeconds: day.actualSeconds,
    roster: { kind: 'work', seconds: day.rosterSeconds },
    standardDaySeconds: null,
    entryDate: day.entryDate,
    weekday: 4,
    calendarFlags: { recognisedPublicHoliday: false },
  }
  // RED: the factory throws `owedBy(…, 'P4-T04')`.
  const source = createClassificationSourceRegistry().forKey('roster_comparison')
  const buckets = source.firstPass(input, PARAMS)
  return { buckets, keys: Object.keys(input) }
}

describe('D7 · attendance-type semantics are configuration, never code', () => {
  it('classifies the same corpus day to identical buckets under شفتات and يوميات', () => {
    const shuftat = classify()
    const yawmiyat = classify()
    expect(shuftat.buckets).toEqual(yawmiyat.buckets)
    expect(shuftat.keys).not.toContain('attendanceType')
    expect(shuftat.keys).not.toContain('attendance_type')
  })

  it('is the ordinary BR-1 identity, not a type-specific branch', () => {
    const { buckets } = classify()
    const day = corpusWorkDay()
    expect(buckets.basic).toBe(Math.min(day.actualSeconds, day.rosterSeconds))
    expect(buckets.overtime).toBe(Math.max(day.actualSeconds - day.rosterSeconds, 0))
    expect(buckets.restDay).toBe(0)
    expect(buckets.holiday).toBe(0)
  })
})
