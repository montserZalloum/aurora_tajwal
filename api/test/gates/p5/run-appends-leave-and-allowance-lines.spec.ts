import { describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P5-T05/T08/T09 review — the run CARRIES the leave-pay and allowance lines (spec §2.1
 * «evaluate(contract, period, inputs, rule_snapshot) — §2.3–§2.12»; PD-363: the run reads,
 * the calculators price, the run writes). T08 and T09 landed their calculators behind the
 * barrel factories; the lanes' runs never called them, so a slip priced by the run alone
 * carried neither line. This spec is the witness that the run does.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the review's wiring the two lines were absent from
 *   every run-produced slip (the calculators were green in isolation only).
 * - **Reaches the writer.** The approved request, the `contract_allowance` row and the
 *   month are the SUBJECT; the two `payslip_line` rows and the slip totals are the run's
 *   OUTCOME.
 * - **Golden not from the SUT.** Leave: one 8 h day on a monthly 600 = `8 × 600/248 =
 *   19.3548` (PRD §5.5.4's table, PD-393). Personal allowance: never prorated (§2.8) —
 *   `150.0000`. Gross = Σ earning lines of the slip, so it includes both.
 * - **Negative control is reachable.** The sibling month without a request or an
 *   allowance row carries neither line type.
 * - **Pins sourced.** spec.md §2.1, §2.7, §2.8; PD-363, PD-393.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-run-extras',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-run-appends-lines',
}

describe('p5 gate · the run carries the leave-pay and allowance lines (PD-363)', () => {
  // PD-619 settles per-class totals, but PD-562 makes rounding date-attributable.
  // A mid-month rule/rate change needs an owner ruling for distributing one class's
  // monthly rounding delta across its differently priced rule-set windows.
  it.fails('BD-B14: prices the month sum once under per_month_total while daily evidence stays exact', async () => {
    await seedPayrollRuleLayer({ parameters: { rounding: {
      enabled: true, granularity: 'nearest_quarter', applied_at: 'per_month_total',
    } } })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 12,
      workedDays: [2, 3],
      secondsByDay: { 2: 28_980, 3: 29_100 },
    })
    const { rows: days } = await ownerPool().query<{ payable_seconds: number }>(
      `SELECT payable_seconds FROM attendance_record WHERE employment_contract_id = $1 ORDER BY entry_date`,
      [month.contract.id],
    )
    expect(days.map((day) => day.payable_seconds)).toEqual([28_980, 29_100])

    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' }, CTX,
    )
    const { rows: basic } = await ownerPool().query<{ quantity_seconds: number; steps: unknown }>(
      `SELECT l.quantity_seconds, t.steps
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
         JOIN resolution_trace t ON t.id = l.trace_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
      [run.run_id, month.contract.id],
    )
    // 28,980 + 29,100 = 58,080 exact; nearest quarter once is 58,500.
    expect(basic[0]?.quantity_seconds).toBe(58_500)
    expect(JSON.stringify(basic[0]?.steps)).toContain('per_month_total')
  })

  it('a monthly slip with one approved leave day and a personal allowance carries both lines', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      // Monday 4 May is the leave day: a work day with no record.
      workedDays: Array.from({ length: 31 }, (_, i) => i + 1).filter((day) => {
        const weekday = new Date(Date.UTC(2026, 4, day)).getUTCDay()
        return weekday !== 5 && day !== 4
      }),
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'approved',
      countsTowardRestWeek: true,
    })
    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'P5-ALLOWANCE-TYPE',
      scope: 'personal',
      amount: '150.0000',
      validFrom: '2026-01-01',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string; status: string; gross: string }>(
      `SELECT id, status, gross::text AS gross FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slip = slips[0]
    if (!slip) throw new Error('the run produced no payslip for the subject')
    expect(slip.status).toBe('computed')

    const lines = await payslipLines(slip.id)
    const leave = lines.find((line) => line.line_type === 'leave_pay')
    const allowance = lines.find((line) => line.line_type === 'allowance_personal')
    expect(leave?.amount, 'PRD §5.5.4: 8 × 600/248 = 19.3548 (PD-393)').toBe('19.3548')
    expect(leave?.quantity_seconds, 'one leave day = the day’s roster hours').toBe(8 * 3600)
    expect(allowance?.amount, 'spec §2.8: personal is never prorated').toBe('150.0000')

    // The slip totals include both: gross = Σ every earning line on the slip (INV-9),
    // summed in the database so no float touches a money figure.
    const { rows: gross } = await ownerPool().query<{ gross: string }>(
      `SELECT SUM(amount)::text AS gross FROM payslip_line
        WHERE payslip_id = $1 AND line_type NOT IN
          ('ss_employee', 'income_tax', 'advance_repayment', 'penalty', 'eos_accrual',
           'difference_negative', 'transfer_out', 'ss_employer_display')`,
      [slip.id],
    )
    expect(slip.gross).toBe(gross[0]?.gross)
  })

  it('a slip with no request and no allowance row carries neither line (negative control)', async () => {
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
    const lines = await payslipLines(slips[0]!.id)
    expect(lines.some((line) => line.line_type === 'leave_pay')).toBe(false)
    expect(lines.some((line) => String(line.line_type).startsWith('allowance_'))).toBe(false)
  })
})
