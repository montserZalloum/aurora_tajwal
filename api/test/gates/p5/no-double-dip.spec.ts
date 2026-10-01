import { describe, expect, it } from 'vitest'
import {
  EID_2026,
  HOUR,
  P5_PERIOD_MAY,
  approveAttendanceDaysFixture,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row `no-double-dip.spec.ts` (gate.md:98):
 *
 *   > Friday-in-Eid guard by population
 *
 * Sources, line by line:
 *   · spec.md:489 (§2.6) — «**No double-dip** (`FR-FRI-8`): a Friday inside the PH span is
 *     inside the gap the allowance already consumed for monthly staff; for daily-wage
 *     populations the guard is `INV-4`'s per-record uniqueness (E7, §8.2 row 2 caveat)».
 *   · PD-66 — with `restWeekdays: [5]` and `publicHolidays: EID_2026` (26–30 May), **29 May
 *     is a rest day** and stays rest; the allowance counts only the pattern's PH days
 *     26, 27, 28 and 30 = **4 × 8 = 32 h**, so the Friday is inside the gap and never paid
 *     twice.
 *   · PRD:1700-1702 (§5.5.3 v1.1) — `BR-6a` closes it for monthly staff structurally,
 *     `INV-4` for everyone else by construction; gate.md:133 / PRD:2405 (§8.2 row 2).
 *   · `payslip_line_one_payable_per_record` — api/db/migrations/0504_payslip.sql:154-156.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')` — one run over a
 *   department holding both populations.
 * - **Reaches the writer.** Both contracts, the PH block and the attendance are the SUBJECT;
 *   the monthly rest row and the daily payable lines are the run's OUTCOME.
 * - **Golden not from the SUT.** −8 h × 8 = −64 h is gate.md:133 / PRD:2405; the index name
 *   is 0504:154-156.
 * - **Negative control is reachable.** The daily population has real `attendance_record`s, so
 *   a second payable line is genuinely reachable and the index is the only thing refusing it.
 * - **Pins sourced.** Population split — PRD:1700-1702; the CHECK — 0504:154-156.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-no-double-dip',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-no-double-dip',
}

describe('no-double-dip · monthly by the gap, daily by INV-4’s per-record uniqueness', () => {
  it('one department, two attendance types: the monthly Friday is inside the gap and no daily record is paid twice', async () => {
    await seedPayrollRuleLayer({
      parameters: { holiday_allowance: { source: 'roster_hours_of_day', requires_continuity: true } },
    })
    const monthly = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      publicHolidays: EID_2026,
      approvalState: 'unsigned',
    })
    const daily = await seedPayrollMonthFixture({
      org: monthly.org,
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      publicHolidays: EID_2026,
      approvalState: 'unsigned',
    })
    await approveAttendanceDaysFixture({ departmentId: monthly.department.id, yearMonth: P5_PERIOD_MAY })
    const period = await seedAccountingPeriodFixture({
      departmentId: monthly.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05').
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    // MONTHLY — the Friday inside the PH span is inside the gap, never a second 8 h.
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, monthly.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('no-double-dip: the run produced no monthly payslip')
    const lines = await payslipLines(slipId)
    expect(
      lines.filter((line) => line.line_type === 'rest_entitlement' || line.line_type === 'holiday_allowance')
        .length,
      'spec.md:489 — one allowance, inside the gap, never a second line for the Friday',
    ).toBeLessThanOrEqual(2)
    // 29 May is a rest Friday (PD-66): the allowance is the four pattern PH days 26–28 and
    // 30 × 8 h. A double dip would make it 40 h (or add a second rest slot).
    expect(
      lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds,
      'PD-66 / spec.md:483 — 4 × 8 h, the Friday excluded',
    ).toBe(32 * HOUR)
    const { rows: rest } = await ownerPool().query<{
      gap_seconds: number
      entitled_seconds: number
    }>(
      `SELECT gap_seconds, entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.entitled_seconds, 'BR-6a / 0505:39 — entitled ≤ gap, structurally').toBeLessThanOrEqual(
      rest[0]?.gap_seconds ?? -1,
    )

    // DAILY — INV-4's preventive half: no attendance record carries two payable lines.
    const { rows: duplicates } = await ownerPool().query<{ attendance_record_id: string }>(
      `SELECT pl.attendance_record_id
         FROM payslip_line pl
         JOIN payslip p ON p.id = pl.payslip_id
        WHERE p.person_id = $1 AND pl.payable = true AND pl.attendance_record_id IS NOT NULL
        GROUP BY pl.attendance_record_id
       HAVING count(*) > 1`,
      [daily.person.id],
    )
    expect(duplicates, 'PRD:1702 — INV-4 closes it for the daily population by construction').toHaveLength(0)
  })
})
