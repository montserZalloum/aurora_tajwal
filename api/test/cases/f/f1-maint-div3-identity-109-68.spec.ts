import { describe, expect, it } from 'vitest'
import { Dec, Money, truncate } from '@tajwal/contracts'
import type { EvaluatedLine } from '../../../src/money/payroll/index.js'
import { createLeavePayCalculator } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedLeaveRequestFixture, seedLeaveTypesFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'

/**
 * Case **F1** — `cases/f/f1-maint-div3-identity-109-68.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:45` (§2.2, Group F):
 *
 *   > `f1-maint-div3-identity-109-68.spec.ts` | 4 × 144 sick hours (24 h units) ⇒ **109.68**;
 *   > = one day's salary per leave day
 *
 * `docs/requirements.md:539` (case F1):
 *
 *   > Maint: 4×144 sick hours paid 109.68 (÷3 @248, 24h-units) — ÷3 = exactly one day's
 *   > salary per leave day under 24h encoding
 *
 * The four salaries and hours are the report's own rows,
 * `verification-scripts/05/maint/Maint_Salary_5_2026 — تقرير التحقق.txt:203-206`:
 *
 *   · احمد علي حسن الداوديه   48 ساعة ⇒ 38.71  [(48 ÷ 248) × 600 ÷ 3]
 *   · بهاءالدين محمود عبدربه الزغبي 24 ساعة ⇒ 12.90  [(24 ÷ 248) × 400 ÷ 3]
 *   · سليم محمد يوسف ذياب     48 ساعة ⇒ 38.71  [(48 ÷ 248) × 600 ÷ 3]
 *   · عبدالله محمود حسن ابو عليا    24 ساعة ⇒ 19.35  [(24 ÷ 248) × 600 ÷ 3]
 *
 * The spec's own reading of the ÷3 identity is `phase-5-payroll/spec.md:494-495` (§2.7):
 * 24 h units ⇒ `24/3 = 8` ⇒ `8 × salary/248 = salary/31` — one leave day's salary.
 *
 * ## RULED: PD-368
 * The two documents state the total as **109.68**. That is the FILE's 2-dp display rounding:
 * the exact sum of the four report rows is `109.677419354838…`; under the schema's own
 * truncation rule (BR-13, INV-6, CONVENTIONS §3: `payslip_line.amount =
 * truncate(exact_amount, 4)`) the system's 4-dp sum is **109.6772** and its 2-dp form
 * `109.67`. `109.68` requires a *round*, which the money layer forbids (`Money` has no round;
 * `lint:money` bans `Math.round`/`toFixed`). PD-368 rules the documents' figure the display
 * rounding, so the spec pins the truncated line figures (109.6772) and the truncated 2-dp
 * form (109.67).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeavePayCalculator()` throws
 *   `owedBy('LeavePayCalculator', 'P5-T08')` (P5-T08 owes leave pay).
 * - **Reaches the writer.** The four persons and their approved SICK requests are the
 *   SUBJECT; the `leave_pay` lines are produced by `LeavePayCalculator`, never by a fixture
 *   (`seedPayslipFixture` is forbidden for `cases/f/*`).
 * - **Golden not from the SUT.** 600/400/600/600 and 48/24/48/24 come from the report;
 *   `salary/31` is spec §2.7's substitution.
 * - **Negative control is reachable.** No «does not happen» branch; the identity is asserted
 *   at four different salaries so a hard-coded rate cannot satisfy it.
 * - **Pins sourced.** gate.md:45; requirements.md:539; the report's four rows at :203-206;
 *   PD-368 (a 2-dp corpus total is the file's display rounding).
 * - **Tenancy probe: N/A.** In-process calculator, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-f1',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-f1-maint-div3',
}

/** `truncate(exact, 4)` — the one site `payslip_line.amount` is stated at (INV-6). */
function amount4(exact: string): Money {
  return truncate(new Dec(exact), 4)
}

function leaveLine(lines: readonly EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === 'leave_pay')
  if (!line) throw new Error(`no leave_pay line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

describe('F1 · Maint ÷3 identity: one day’s salary per leave day at 24 h units (109.68 across four)', () => {
  it('four SICK requests (48/24/48/24 h) at 600/400/600/600 pay salary ÷ 31 per day', async () => {
    // PD-384: the pay model is the resolved rule's code — the layer is the SUBJECT.
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    // The four report rows, in the report's order (report :203-206).
    const rows = [
      { payRate: '600.0000', days: '2.00', from: '2026-05-04', to: '2026-05-05' },
      { payRate: '400.0000', days: '1.00', from: '2026-05-04', to: '2026-05-04' },
      { payRate: '600.0000', days: '2.00', from: '2026-05-11', to: '2026-05-12' },
      { payRate: '600.0000', days: '1.00', from: '2026-05-11', to: '2026-05-11' },
    ] as const

    const perPerson: Money[] = []
    for (const row of rows) {
      const month = await seedPayrollMonthFixture({
        period: '2026-05',
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: row.payRate,
        hoursPerDay: 8,
        // The leave formula reads the roster's pattern hours; it does not need classification.
        classify: false,
        nameAr: `F1 ${row.payRate}`,
      })
      const request = await seedLeaveRequestFixture({
        personId: month.person.id,
        contractId: month.contract.id,
        leaveTypeId: sick,
        from: row.from,
        to: row.to,
        // 24 h units: 48 ledger hours = 2 days, 24 ledger hours = 1 day (report :203-206).
        days: row.days,
        status: 'approved',
      })

      // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
      const lines = await createLeavePayCalculator().compute(
        { leaveRequestId: request.id, employmentContractId: month.contract.id },
        CTX,
      )
      perPerson.push(amount4(leaveLine(lines).exactAmount))
    }

    // The report's own per-row figures, at the line's 4-dp scale.
    expect(perPerson.map((money) => money.toString())).toEqual([
      '38.7096', // (48 ÷ 248) × 600 ÷ 3
      '12.9032', // (24 ÷ 248) × 400 ÷ 3
      '38.7096', // (48 ÷ 248) × 600 ÷ 3
      '19.3548', // (24 ÷ 248) × 600 ÷ 3
    ])

    // The identity per person: a full day's salary = salary ÷ 31 (spec §2.7) — the ONE-day
    // row on 600 (the fourth); the first row is two days.
    expect(perPerson[3]?.toString()).toBe(truncate(new Dec('600').div(31), 4).toString())

    const exactTotal = Money.sum([...perPerson])
    expect(exactTotal.toString()).toBe('109.6772')
    // RULED: PD-368 — gate.md:45 / requirements.md:539 state 109.68, the FILE's display
    // rounding of 109.677419…; the system truncates, so its 2-dp form is 109.67.
    expect(truncate(exactTotal, 2).toString()).toBe('109.67')
  })
})
