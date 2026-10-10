import { describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P5-FIX-21 — PD-433 (DECISIONS.md, the LAST table) / PD-412's owed schema change:
 * `payslip_line.leave_type_id` (migration 0519). The leave engine writes the request's
 * leave type on its `leave_pay` line, so a person carrying BOTH sick and annual leave in
 * one month (golden يوسف زعل حسين أبو نوير: sick 24 h + annual 8 h) is TWO typed lines,
 * never one typeless line the harness cannot split between the file's BE/BF and BG/BH
 * column pairs (PD-412's recorded limitation, closed here).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before 0519, `payslip_line` carries no `leave_type_id`
 *   column at all — this file is red on the column not existing; once the migration
 *   lands and before the engine writes it, red on every `leave_type_id` reading NULL.
 * - **Reaches the writer.** Two approved requests are the SUBJECT; the run
 *   (`createPayrollRunService().start`, T05/T08's wiring, PD-363) is what prices and
 *   inserts the two `leave_pay` lines — the fixture never writes a line itself.
 * - **Golden not from the SUT.** Sick 3 worked days / annual 1 worked day at 8 h/day is
 *   the fixture's own roster cover, not a figure the implementation computed.
 * - **Negative control is reachable.** A direct INSERT of an untyped `leave_pay` row, and
 *   of a `basic` row naming a leave type, are both real writes the CHECK must refuse —
 *   not absent ones.
 * - **Pins sourced.** DECISIONS.md PD-433 (the last table), PD-412; 0519's CHECK name
 *   `payslip_line_leave_pay_has_type`; `api/test/fixtures/p5/index.ts`'s
 *   `seedLeaveTypesFixture` for the stable SICK/ANNUAL seed keys.
 * - **Tenancy probe: N/A — no new route.** `GET /payslips/{id}` (the read that now
 *   returns `leave_type_id`, `run/reads.ts`'s `mapLine`) is scoped by the same
 *   `scoped()` call `loadSlipScoped`/`loadLines` already use. The sibling
 *   `GET /payroll/runs/{id}` route's tenancy probe is
 *   `gates/p5/run-lifecycle.spec.ts:182`; no existing spec probes `/payslips/{id}`
 *   itself from a second legal entity.
 */

const CTX: WriteContext = {
  actorId: 'p5-fix-21',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-fix-21-leave-line-carries-type',
}

describe('P5-FIX-21 · a leave_pay line carries its leave type (PD-433)', () => {
  it('a month with both a sick and an annual request carries two typed leave_pay lines', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    const annual = leaveTypes.ANNUAL
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    // May 2026: 1 May is a Friday, so Fridays fall on 1/8/15/22/29 (restWeekdays [5]).
    // Sick: Tue–Thu 5–7 May (3 days). Annual: Tue 12 May (1 day). Neither is a Friday.
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      workedDays: Array.from({ length: 31 }, (_, i) => i + 1).filter((day) => {
        const weekday = new Date(Date.UTC(2026, 4, day)).getUTCDay()
        return weekday !== 5 && ![5, 6, 7, 12].includes(day)
      }),
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-05',
      to: '2026-05-07',
      days: '3.00',
      status: 'approved',
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-12',
      to: '2026-05-12',
      days: '1.00',
      status: 'approved',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slip = slips[0]
    if (!slip) throw new Error('the run produced no payslip for the subject')

    const lines = await payslipLines(slip.id)
    const leaveLines = lines.filter((line) => line['line_type'] === 'leave_pay')
    expect(leaveLines, 'one leave_pay line per request — never one folded line').toHaveLength(2)

    const sickLine = leaveLines.find((line) => line['leave_type_id'] === sick)
    const annualLine = leaveLines.find((line) => line['leave_type_id'] === annual)
    expect(sickLine, "the sick request's line names the SICK type").toBeTruthy()
    expect(annualLine, "the annual request's line names the ANNUAL type").toBeTruthy()
    expect(sickLine?.['quantity_seconds'], 'sick: 3 roster days at 8 h').toBe(3 * 8 * 3600)
    expect(annualLine?.['quantity_seconds'], 'annual: 1 roster day at 8 h').toBe(8 * 3600)
  })

  it('the CHECK refuses an untyped leave_pay row, and a typed non-leave row, as real writes', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
    })
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // A real run, no leave request — the same negative-control shape
    // `run-appends-leave-and-allowance-lines.spec.ts` uses — gives a REAL payslip to
    // attempt the two forbidden direct writes against.
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const payslipId = slips[0]?.id
    if (!payslipId) throw new Error('the run produced no payslip for the CHECK negative control')

    await expect(
      ownerPool().query(
        `INSERT INTO payslip_line
           (id, payslip_id, line_type, hour_class, quantity_seconds, quantity, unit_rate,
            exact_amount, amount, sequence)
         VALUES ('P5FIX21-UNTYPED-LEAVE', $1, 'leave_pay', 'leave', $2, NULL, NULL,
                 $3::numeric, $3::numeric, 999)`,
        [payslipId, 8 * 3600, '19.3548'],
      ),
      "0519's CHECK refuses a leave_pay row with NULL leave_type_id",
    ).rejects.toMatchObject({ code: '23514', constraint: 'payslip_line_leave_pay_has_type' })

    await expect(
      ownerPool().query(
        `INSERT INTO payslip_line
           (id, payslip_id, line_type, hour_class, quantity_seconds, quantity, unit_rate,
            exact_amount, amount, sequence, leave_type_id)
         VALUES ('P5FIX21-TYPED-BASIC', $1, 'basic', 'basic', $2, NULL, NULL,
                 $3::numeric, $3::numeric, 998, $4)`,
        [payslipId, 8 * 3600, '10.0000', sick],
      ),
      "0519's CHECK refuses a NON-leave_pay row that names a leave_type_id — both directions",
    ).rejects.toMatchObject({ code: '23514', constraint: 'payslip_line_leave_pay_has_type' })
  })
})
