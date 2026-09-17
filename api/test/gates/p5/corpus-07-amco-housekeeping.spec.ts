import { afterAll, describe, expect, it } from 'vitest'
import {
  bucketCounts,
  configureProfile,
  loadInputs,
  loadUnit,
  reportUnit,
  seedCorpusEntity,
  type CorpusEntity,
} from '../../corpus/harness.js'
import { diffHours } from '../../corpus/hours-diff.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12 for **07/amco-housekeeping** (July 2026).
 *
 * **THIS UNIT HAS NO MONEY.** Its sheet is an hours-only classification (the payroll
 * lines are empty by construction; the money witness belongs to phase 7's `billing_ot`)
 * and `profile.column_map` maps every column to `{line_type: null}`. So this spec does
 * NOT run a payslip diff: it seeds the persons/contracts/attendance and runs the REAL
 * phase-4 classification, then `diffHours` (`api/test/corpus/hours-diff.ts`) compares
 * the sheet's `REG`/`OT`/`OTH` hours against the classification's summed per-day
 * seconds — `REG` ↔ `basic_seconds`, `OT` ↔ `overtime_seconds`, `OTH` ↔
 * `rest_day_seconds + holiday_seconds`. The result is the harness's `DiffResult`, so
 * `bucketCounts`/`reportUnit` read it unchanged.
 *
 * **PD-408 ruling 5: NOW SEEDED THROUGH `loadInputs`.** Each day's seconds are the sum of
 * the employee's three grids (`hours_by_day + overtime_by_day + holiday_by_day`), the
 * rest weekdays come from `rest_weekdays` (5 = Friday) and the cover is the grid's modal
 * day (8 h). The old direct seeding wrote only `hours_by_day` and no rest weekdays, so
 * the Friday «OT Holiday» hours classified as ordinary work — 93 (d) rows. The fixture's
 * `hours_per_day = 10` no longer throws: `loadInputs` derives the cover from the grid.
 *
 * ONE `it()` — PD-147 truncates between tests.
 */
describe('p5 gate · corpus 07/amco-housekeeping', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    await entity?.cleanup()
  })

  it('classifies the hours sheet and finds bucket (d) empty', async () => {
    const unit = loadUnit('07/amco-housekeeping')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)

    const diff = await diffHours(unit, inputs.months)
    const reportPath = reportUnit(unit, diff)

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
