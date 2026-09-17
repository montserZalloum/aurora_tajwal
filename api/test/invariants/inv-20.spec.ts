import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { ownerPool } from '../setup.js'
import { seedOrgFixture, seedPersonFixture } from '../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  personMonthDeductionRows,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../fixtures/p5/index.js'

/**
 * PRD-INV-20. `gate.md` §2.1 row 10:
 *
 *   > two runs in two departments for one person post **one** `ss_employee` and
 *   > **one** `income_tax` line in a month; the second becomes a visible reservation
 *   > or reads the posted one; the `UNIQUE` key is the mechanism
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService','P5-T05')` — the two runs that would both post the
 *   person-level deduction do not exist yet. The schema half is GREEN today
 *   (migration 0504's `person_month_deduction_one_per_person_month_type`).
 * - **Reaches the writer.** The `person_month_deduction` rows are the RUN's output;
 *   the fixture seeds only the contracts and periods. The schema case ATTEMPTS the
 *   duplicate directly.
 * - **Golden not from the SUT.** No money arithmetic. The one-per-person-month rule
 *   and the reservation: spec §1.2 (`spec.md:121-131`), BR-9c
 *   (`requirements.md:305`), `docs/PRD.md:1767-1773` (§5.5.6).
 * - **Negative control is reachable.** The second run is over a DIFFERENT department
 *   and a DIFFERENT accounting period for the SAME person, which is exactly the shape
 *   that would double-deduct without the ledger.
 * - **Pins sourced.** `person_month_deduction_one_per_person_month_type` and `23505`:
 *   `0504:243-244`. `income_tax`/`ss_employee` as person-level types: `0504:233-234`.
 * - **Tenancy probe: N/A.** Service + schema only.
 */

const CTX: WriteContext = {
  actorId: 'p5-inv20',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv20-deduction',
}

describe('INV-20 · one deduction per person per month per type', () => {
  it('posts one ss_employee and one income_tax across two departments (RED: P5-T05 owes the runs)', async () => {
    await seedPayrollRuleLayer()
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [4, 5, 6, 7],
    })
    const secondOrg = await seedOrgFixture({ n: 2 })
    const second = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [4, 5, 6, 7],
      personId: first.person.id,
      org: secondOrg,
    })
    const periodA = await seedAccountingPeriodFixture({
      departmentId: first.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const periodB = await seedAccountingPeriodFixture({
      departmentId: second.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: `createPayrollRunService()` throws
    // `PayrollRunService is not implemented yet — P5-T05 owes it`.
    const runs = createPayrollRunService()
    await runs.start({ accounting_period_id: periodA.id, version_kind: 'payment' }, CTX)
    await runs.start({ accounting_period_id: periodB.id, version_kind: 'payment' }, CTX)

    const rows = await personMonthDeductionRows(first.person.id, P5_PERIOD_MAY)
    const byType = new Map<string, number>()
    for (const row of rows) {
      const type = String(row['line_type'])
      byType.set(type, (byType.get(type) ?? 0) + 1)
    }
    expect(byType.get('ss_employee'), 'one subscription per person (BR-9c)').toBe(1)
    expect(byType.get('income_tax'), 'one income-tax line per person per month (INV-20)').toBe(1)
  })

  it('refuses a second person_month_deduction for one (person, month, type) (green schema anchor)', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 8620, nameAr: 'شخص INV-20' })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [4],
      personId: person.id,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
    })

    // The control: a valid reservation lands.
    await ownerPool().query(
      `INSERT INTO person_month_deduction
         (id, person_id, year_month, line_type, payroll_run_id, status)
       VALUES ('INV20-RESERVED', $1, $2, 'ss_employee', $3, 'reserved')`,
      [person.id, P5_PERIOD_MAY, run.id],
    )

    await expect(
      ownerPool().query(
        `INSERT INTO person_month_deduction
           (id, person_id, year_month, line_type, payroll_run_id, status)
         VALUES ('INV20-DUPLICATE', $1, $2, 'ss_employee', $3, 'reserved')`,
        [person.id, P5_PERIOD_MAY, run.id],
      ),
      'the UNIQUE key is what makes the second deduction read the reservation instead',
    ).rejects.toMatchObject({
      code: '23505',
      constraint: 'person_month_deduction_one_per_person_month_type',
    })
  })
})
