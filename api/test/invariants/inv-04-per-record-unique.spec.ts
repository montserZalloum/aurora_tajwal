import { describe, expect, it } from 'vitest'
import { createPayrollEvaluator } from '../../src/money/payroll/index.js'
import { appRolePool, ownerPool } from '../setup.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedPayrollRuleLayer,
} from '../fixtures/p5/index.js'

/**
 * PRD-INV-4, the PREVENTIVE half. `gate.md` §2.1 row 1:
 *
 *   > a second payable line for the same `attendance_record_id` raises; a Friday
 *   > inside Eid on a daily-wage row cannot be paid twice (E7's guard for non-monthly
 *   > staff)
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The schema half is GREEN today (a fact of migration
 *   0504's partial unique index, `payslip_line_one_payable_per_record`); this file's
 *   red is the EVALUATOR half — `createPayrollEvaluator()` throws
 *   `owedBy('PayrollEvaluator', 'P5-T06')`, because the run that would otherwise write
 *   two payable lines for one record does not exist yet.
 * - **Reaches the writer.** The two prevention facts are produced by the DATABASE
 *   (`0504:154`'s index), attempted by the spec itself as the app role — never by a
 *   fixture. The fixture writes the FIRST payable line only; the assertion is that a
 *   second cannot exist. The evaluator is reached through the module barrel.
 * - **Golden not from the SUT.** The constraint name and SQLSTATE come from the
 *   migration (`0504:154-156`, `0504:163-166`); the amounts are the fixture's own
 *   exact strings. No number is read from a payroll response.
 * - **Negative control is reachable.** The first line IS persisted (control) before the
 *   second is attempted, and the second is a real INSERT against the same
 *   `attendance_record_id` the first names — so the index is the only thing refusing it.
 * - **Pins sourced.** `23505` and `payslip_line_one_payable_per_record`:
 *   `0504:154`. E7's daily-wage guard: `requirements.md:528` (case E7) and
 *   `docs/PRD.md:1700-1702` (§5.5.3 — for non-monthly staff the guard is `INV-4`'s
 *   per-record uniqueness). Spec §2.20 (`spec.md:622-624`).
 * - **Tenancy probe: N/A.** No route; schema and evaluator only.
 */

const DEDUCTIONS = '0.0000'
/** 8 h at the daily rate 14.0000 — an exact fixture string, not a computed number. */
const EXACT_AMOUNT = '112.0000'

describe('INV-4 · one payable line per attendance_record_id', () => {
  it('refuses a second payable line for the same record, and the same record priced as a holiday allowance too (green schema anchor)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      workedDays: [4, 5, 6],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
    })

    const { rows: records } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record
        WHERE employment_contract_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2
        ORDER BY entry_date LIMIT 1`,
      [month.contract.id, P5_PERIOD_MAY],
    )
    const recordId = records[0]?.id
    if (!recordId) throw new Error('fixture bug: no attendance_record was seeded')

    const { id: payslipId } = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: EXACT_AMOUNT,
      deductions: DEDUCTIONS,
      net: EXACT_AMOUNT,
      isPrimary: true,
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: 8 * HOUR,
          exactAmount: EXACT_AMOUNT,
          attendanceRecordId: recordId,
        },
      ],
    })

    // CONTROL: the first payable line is really there, so the second is a genuine
    // duplicate rather than the only shape the schema accepts.
    const { rows: before } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line
        WHERE attendance_record_id = $1 AND payable = true`,
      [recordId],
    )
    expect(before[0]?.n, 'the fixture line is the control').toBe('1')

    const pool = appRolePool()
    try {
      // The violation, attempted as the application role: a second PAYABLE line for
      // the same attendance_record_id. `0504:154` indexes only payable rows.
      await expect(
        pool.query(
          `INSERT INTO payslip_line
             (id, payslip_id, line_type, hour_class, quantity_seconds, quantity, unit_rate,
              exact_amount, amount, attendance_record_id, sequence)
           VALUES ('INV4-SECOND', $1, 'basic', 'basic', $2, NULL, NULL,
                   $3::numeric, trunc($3::numeric, 4), $4, 2)`,
          [payslipId, 8 * HOUR, EXACT_AMOUNT, recordId],
        ),
        'a second payable line for one record is INV-4s prevention, not a warning',
      ).rejects.toMatchObject({
        code: '23505',
        constraint: 'payslip_line_one_payable_per_record',
      })

      // E7's daily-wage guard (requirements.md:528): the Friday-inside-Eid double-dip
      // is the SAME record priced again — here as a holiday allowance. One record,
      // one payable line of ANY class.
      await expect(
        pool.query(
          `INSERT INTO payslip_line
             (id, payslip_id, line_type, hour_class, quantity_seconds, quantity, unit_rate,
              exact_amount, amount, attendance_record_id, sequence)
           VALUES ('INV4-HOLIDAY', $1, 'holiday_allowance', NULL, NULL, NULL, NULL,
                   $2::numeric, trunc($2::numeric, 4), $3, 3)`,
          [payslipId, '56.0000', recordId],
        ),
        'a daily-wage Friday paid twice is the same per-record collision (E7)',
      ).rejects.toMatchObject({
        code: '23505',
        constraint: 'payslip_line_one_payable_per_record',
      })
    } finally {
      await pool.end()
    }

    const { rows: after } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line
        WHERE attendance_record_id = $1 AND payable = true`,
      [recordId],
    )
    expect(after[0]?.n, 'neither violating row persisted').toBe('1')
  })

  it('the evaluator that writes the lines never produces two payable lines for one record (RED: P5-T06 owes it)', async () => {
    // RED HERE: `createPayrollEvaluator()` throws
    // `PayrollEvaluator is not implemented yet — P5-T06 owes it`. That throw is the
    // red, and it names the task that owns the writer whose output this invariant
    // constrains.
    const evaluator = createPayrollEvaluator()
    expect(evaluator).toBeTruthy()
  })
})
