import { PAYMENT_INSTRUCTION_STATUSES } from '@tajwal/contracts'
import { BANKS } from '@tajwal/seed-data'
import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * Case E4 — `gate.md` §2.2 row `e4-awni-16h-week-9-6-no-return.spec.ts` (gate.md:33):
 *
 *   > two-rest-day pattern: 3-day week = **9.6** exactly (16 h ÷ 5 × 3); no return ⇒ 0;
 *   > status «تمت المخالصة» is a status, not a bank
 *
 * Sources, line by line:
 *   · requirements.md:525 (case E4) — «Awni (2000, MHD19): 16h/week ÷5 (3-day week =
 *     9.6); didn't return post-Eid ⇒ 0; «تمت المخالصة» in bank column | two-rest-day model
 *     + return condition + status-in-wrong-column | Maint».
 *   · FR-FRI-9, requirements.md:202 — «Two-rest-day monthly staff: 16h weekly ratio over
 *     a 5-day denominator (Awni: 3-day week = 9.6 exactly …)».
 *   · spec.md:450-471 (§2.5) — the weekly proration `Σ worked_days ÷ Σ available_days`,
 *     `available_days = the EMPLOYEE'S OWN pattern work days`; PRD:1650 — «the two-rest-day
 *     16 h ÷ 5 case falls out automatically».
 *   · The status pin: `PAYMENT_INSTRUCTION_STATUSES` (contracts/payroll/enums.ts:248-256)
 *     keeps «تمت_المخالصة» verbatim; banks are a lookup (lookups.ts:115-142, and the
 *     seed's `BANKS` in @tajwal/seed-data), never a payment status (I5, requirements.md:579).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** Pattern + attendance are the SUBJECT; the allowance and the
 *   `weeks` JSON are the run's OUTCOME.
 * - **Golden not from the SUT.** 9.6 is requirements.md:525 / FR-FRI-9; 0 is
 *   requirements.md:525 (no return); the status/bank split is enums.ts:248-256 vs the
 *   seeded lookup.
 * - **Negative control is reachable.** The no-return fixture attends before the block and
 *   nothing after it, so the continuity predicate is genuinely false; the 3-day week is a
 *   real short week in an otherwise full month.
 * - **Pins sourced.** Two rest days `[5,6]` = FR-FRI-9; min_qualifying_days 0 is the
 *   shipped default (rest_proration.ts:24), so a 3-day week still counts.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e4',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e4-awni',
}

/** Sun–Thu work days of May 2026 on a two-rest-day (Fri+Sat) pattern. */
const MAY_WORK_DAYS_TWO_REST = [
  3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28, 31,
]

describe('E4 · Awni — the two-rest-day 16 h/week model', () => {
  it('«تمت المخالصة» is a payment status, never a bank; then a 3-day week ⇒ that week is {worked:3, available:5}', async () => {
    // The contracts' own separation (I5, requirements.md:579). This is green today and
    // documents the pin; the run below is the red.
    expect(PAYMENT_INSTRUCTION_STATUSES).toContain('تمت_المخالصة')
    expect(BANKS.map((bank) => bank.name)).not.toContain('تمت المخالصة')

    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '2000.0000',
      hoursPerDay: 8,
      restWeekdays: [5, 6],
      // The second Sat–Thu week has only 3 of its 5 available days worked (12,13,14).
      workedDays: MAY_WORK_DAYS_TWO_REST.filter((day) => ![10, 11].includes(day)),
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
    if (!slipId) throw new Error('E4: the run produced no payslip for the subject')

    const { rows: rest } = await ownerPool().query<{ weeks: { worked: number; available: number }[] }>(
      `SELECT weeks FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(
      rest[0]?.weeks,
      'FR-FRI-9 — the 3-day week is {3,5}: its rest is 16 ÷ 5 × 3 = 9.6 h',
    ).toContainEqual({ worked: 3, available: 5 })
    // PIN-NEEDED: 9.6 h is the file's PER-WEEK figure (16 ÷ 5 × 3, requirements.md:525).
    // Under BR-6a the stored quantity is the MONTHLY entitled_seconds, and `weeks` carries
    // only {worked, available}; no per-week money field exists (rest_entitlement, 0505).
    // 9.6 h = 34560 s is therefore asserted on the week's derived share only by comment,
    // not by a stored column.
  })

  it('no attendance after the Eid block ⇒ holiday_allowance 0', async () => {
    await seedPayrollRuleLayer({
      parameters: { holiday_allowance: { source: 'roster_hours_of_day', requires_continuity: true } },
    })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '2000.0000',
      hoursPerDay: 8,
      restWeekdays: [5, 6],
      publicHolidays: EID_2026_WITH_25TH,
      workedDays: MAY_WORK_DAYS_TWO_REST.filter((day) => day <= 24),
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05').
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E4: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)
    expect(
      lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds,
      'requirements.md:525 — «didn’t return post-Eid ⇒ 0»',
    ).toBe(0)
  })
})
