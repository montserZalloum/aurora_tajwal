import type { AttendanceType, PayRateKind } from '@tajwal/contracts'
import { afterAll, describe, expect, it } from 'vitest'
import { seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { bucketCounts, loadUnit, reportUnit, seedCorpusEntity, type CorpusEntity } from '../../corpus/harness.js'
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
 * **SEEDED DIRECTLY, NOT THROUGH `loadInputs`.** The fixture's `hours_per_day` is 10
 * (the sheet's whole nominal day, regular 8 + OT 2), but `seedRosterCoverFixture`
 * accepts only the seeded 8/12/16 shift types — a 10 h cover is a hard throw
 * (`p2/index.ts:812`). Since AMCO's regular day IS 8 h, this spec seeds an 8 h cover
 * and lets the grid's 10 h records split 8 basic + 2 OT in phase 4. **Reported as a
 * fixture defect: `07-amco-housekeeping` `inputs.employees[].hours_per_day = 10` does
 * not match any seeded shift type.**
 *
 * **RED AT THE END OF T26**; the report under `api/test/corpus/out/` is the deliverable.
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
    await seedPayrollRuleLayer()
    const months: Record<string, Awaited<ReturnType<typeof seedPayrollMonthFixture>>> = {}
    let org: Awaited<ReturnType<typeof seedPayrollMonthFixture>>['org'] | undefined
    for (const employee of unit.inputs.employees) {
      const secondsByDay: Record<number, number> = {}
      for (const [day, seconds] of Object.entries(employee.hours_by_day ?? {})) {
        secondsByDay[Number(day)] = seconds
      }
      const month = await seedPayrollMonthFixture({
        period: unit.profile.period,
        attendanceType: employee.attendance_type as AttendanceType,
        payRateKind: (employee.pay_rate_kind ?? 'monthly') as PayRateKind,
        payRate: employee.pay_rate ?? '0.0000',
        nameAr: employee.person_key,
        hoursPerDay: 8,
        restWeekdays: [],
        workedDays: [],
        secondsByDay,
        ssEnrolled: true,
        ssRegisteredWage: employee.pay_rate ?? '0.0000',
        ...(org ? { org } : {}),
      })
      org = month.org
      months[employee.person_key] = month
    }

    const diff = await diffHours(unit, months)
    const reportPath = reportUnit(unit, diff)

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
