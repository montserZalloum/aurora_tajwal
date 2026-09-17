import { describe, expect, it } from 'vitest'
import {
  EID_2026,
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * Case E7 — `gate.md` §2.2 row `e7-golden-friday-29-double-dip.spec.ts` (gate.md:36):
 *
 *   > monthly rows: the Friday is inside the gap the allowance consumed (−8 h each);
 *   > daily-wage rows: `INV-4` rejects the second line
 *
 * Sources, line by line:
 *   · requirements.md:528 (case E7) — «Golden Friday-29-inside-Eid paid twice (48h lump +
 *     F5) — 64h/8 people | double-dip violation (س52) | Golden».
 *   · spec.md:489 (§2.6) — «**No double-dip** (`FR-FRI-8`): a Friday inside the PH span is
 *     inside the gap the allowance already consumed for monthly staff; for daily-wage
 *     populations the guard is `INV-4`'s per-record uniqueness».
 *   · PRD:1700-1702 (§5.5.3 v1.1) — `BR-6a` closes it for monthly staff structurally,
 *     `PRD-INV-4` for everyone else by construction; gate.md:133 / PRD:2405 (§8.2 row 2).
 *   · PD-66 — a rest day among the PH dates stays REST (fixtures/p2/index.ts:267-291,
 *     p5/month.ts:190). With `restWeekdays: [5]` and `publicHolidays: EID_2026` (26–30),
 *     **29 May is a rest day**: it is in neither `available` nor the allowance, so the
 *     allowance counts only the pattern's PH days 26, 27, 28, 30 = **4 × 8 = 32 h**.
 *   · `payslip_line_one_payable_per_record` — api/db/migrations/0504_payslip.sql:154-156.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The monthly half is `owedBy('PayrollRunService',
 *   'P5-T05')`. The daily half is a landed schema fact (the unique index) and is stated as
 *   such; `invariants/inv-04-per-record-unique.spec.ts` owns its own file.
 * - **Reaches the writer.** Monthly: the run produces the rest/holiday rows. Daily: the
 *   second payable line is an attempted violation of the landed index (PRD §8.1).
 * - **Golden not from the SUT.** 32 h = the four pattern PH days (spec.md:483, PD-66);
 *   −8 h each / 64 h total is gate.md:133 / PRD:2405.
 * - **Negative control is reachable.** The allowance falsifier is exact: a run that paid
 *   Friday 29 too would give 40 h, not 32 h; the daily fixture has one real
 *   `attendance_record`, so the second line is a genuinely reachable duplicate.
 * - **Pins sourced.** `23505` / `payslip_line_one_payable_per_record` — 0504:154-156;
 *   the 32 h — PD-66 + spec.md:483.
 * - **Tenancy probe: N/A.** In-process services, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e7',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e7-double-dip',
}

describe('E7 · Golden Friday 29 in Eid — no double-dip, by population', () => {
  it('monthly: 29 May is rest, so the allowance is 4 PH days = 32 h and entitled ≤ gap', async () => {
    await seedPayrollRuleLayer({
      parameters: { holiday_allowance: { source: 'roster_hours_of_day', requires_continuity: true } },
    })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      publicHolidays: EID_2026,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: P5-T05 owes the run lifecycle.
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E7: the run produced no payslip for the subject')
    const { rows: lines } = await ownerPool().query<{ line_type: string; quantity_seconds: number | null }>(
      `SELECT line_type, quantity_seconds FROM payslip_line WHERE payslip_id = $1`,
      [slipId],
    )
    // 26, 27, 28 and 30 May only — 29 is a rest Friday (PD-66) and is never in the
    // allowance; a double dip would make this 40 h (or a second rest slot).
    expect(
      lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds,
      'spec.md:483 + PD-66 — four PH days × 8 h, never the Friday too',
    ).toBe(32 * HOUR)

    const { rows: rest } = await ownerPool().query<{
      gap_seconds: number
      entitled_seconds: number
      weeks: { worked: number; available: number }[]
    }>(
      `SELECT gap_seconds, entitled_seconds, weeks FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.entitled_seconds, 'BR-6a / 0505:39 — entitled ≤ gap, structurally').toBeLessThanOrEqual(
      rest[0]?.gap_seconds ?? -1,
    )
    expect(rest[0]?.gap_seconds, 'BR-6a — 248 − 208 = 40 h').toBe(40 * HOUR)
    // The week containing 29 May (Sat 23 – Thu 28) excludes the rest Friday by construction;
    // its available count is the pattern's own work days, never the Friday.
    expect(
      (rest[0]?.weeks ?? []).reduce((sum, week) => sum + week.available, 0),
      'PRD:1624 — available is the employee’s own pattern work days',
    ).toBeLessThan(31)
  })

  it('daily-wage: INV-4’s per-record uniqueness refuses a second payable line (0504:154-156)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      workedDays: [2, 3, 4],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
    })
    const { rows: records } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1 ORDER BY entry_date LIMIT 1`,
      [month.contract.id],
    )
    const recordId = records[0]?.id
    if (!recordId) throw new Error('E7: the daily month fixture wrote no attendance record')

    // Attempt the violation: two payable lines for one attendance_record_id. The fixture
    // inserts both lines, so the second raises the index the preventive half of INV-4 is.
    await expect(
      seedPayslipFixture({
        payrollRunId: run.id,
        personId: month.person.id,
        contractId: month.contract.id,
        periodRef: P5_PERIOD_MAY,
        gross: '112.0000',
        deductions: '0.0000',
        net: '112.0000',
        lines: [
          {
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: 8 * HOUR,
            exactAmount: '112.0000',
            attendanceRecordId: recordId,
            sequence: 1,
          },
          {
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: 8 * HOUR,
            exactAmount: '112.0000',
            attendanceRecordId: recordId,
            sequence: 2,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: '23505', constraint: 'payslip_line_one_payable_per_record' })
  })
})
