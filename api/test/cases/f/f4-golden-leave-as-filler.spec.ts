import { describe, expect, it } from 'vitest'
import { Dec, truncate } from '@tajwal/contracts'
import type { EvaluatedLine } from '../../../src/money/payroll/index.js'
import { createLeavePayCalculator } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  HOUR,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'

/**
 * Case **F4** — `cases/f/f4-golden-leave-as-filler.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:48` (§2.2, Group F):
 *
 *   > `f4-golden-leave-as-filler.spec.ts` | صابرين 160 + 8 = 168 ⇒ **500**; balances
 *   > 96/112 h = 12/14 days
 *
 * `docs/requirements.md:542` (case F4): «Golden: leave at full rate, 8h units, balance grids
 * (96/112h = 12/14 days); leave hours plug salary gaps exactly (صابرين 160+8=168→500)».
 * `docs/PRD.md:1721` (§5.5.4) states the identity: «leave hours equal exactly the roster
 * hours that went missing»; `docs/PRD.md:1716` gives the substitution for a monthly 8 h day
 * (`salary ÷ the month's roster hours`), and `spec.md:494` says «a 6 h transition day is 6 h».
 *
 * The pattern: 21 work days × 8 h = **168 h** (May 2026 with Fri+Sat rest — 31 − 5 Fridays
 * − 5 Saturdays = 21). PD-393: the basic hourly of a monthly 8 h day is `salary ÷ 248`
 * (PRD §5.5.4's own table: `8 × salary/248 = salary/31`), so the leave day is
 * `8 × 500/248 = 16.1290…`; «160 + 8 = 168 ⇒ 500» is the RUN's identity — 160 worked + 8
 * leave = the 168 roster hours, and the 80 h rest gap (BR-6a) completes 248 ⇒ 500.00. The
 * leave line alone is never 500/21: a 168 denominator would pay the same day 23.8095 here
 * and 19.3548 for the same man on a Friday-only pattern (F1), two prices for one day.
 *
 * THE BALANCE GRIDS (96/112 h = 12/14 days at 8 h units) are the SUBJECT of this case, not an
 * outcome: a `leave_balance` row seeded by a fixture already carries the column a spec would
 * assert (ORCHESTRATION §2.5 A, «reaches the writer»). The 8 h day unit is proven here through
 * the leave line's own `quantitySeconds`; the day-count projection is the writer's job in
 * `sick-does-not-carry-over.spec.ts` and the opening-balance route (`cases/f/f6-*`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeavePayCalculator()` throws
 *   `owedBy('LeavePayCalculator', 'P5-T08')`.
 * - **Reaches the writer.** The approved request and the month's roster are the SUBJECT; the
 *   `leave_pay` line is the calculator's output. `seedPayslipFixture` is forbidden here.
 * - **Golden not from the SUT.** 160/8/168/500 are requirements.md:542; `8 × salary/248`
 *   is PRD §5.5.4's own substitution (PRD.md:1716).
 * - **Negative control is reachable.** The 248 h denominator is proven load-bearing by
 *   asserting the value differs from the pattern's own 168 (`8 × 500/168 = 23.8095`).
 * - **Pins sourced.** gate.md:48; requirements.md:542; PRD.md:1716,1721.
 * - **Tenancy probe: N/A.** In-process calculator, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-f4',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-f4-golden',
}

function leaveLine(lines: readonly EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === 'leave_pay')
  if (!line) throw new Error(`no leave_pay line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

describe('F4 · Golden leave-as-filler: 160 + 8 = 168 ⇒ 500; the day is 8 roster hours', () => {
  it('one 8 h leave day on a 168 h/500 pattern is 8 × 500/248 = 16.1290 (PD-393)', async () => {
    // PD-384: the pay model is the resolved rule's code — the layer is the SUBJECT.
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      hoursPerDay: 8,
      // Fri + Sat rest ⇒ 21 work days × 8 h = 168 h, the file's month pattern.
      restWeekdays: [5, 6],
      workedDays: Array.from({ length: 31 }, (_, i) => i + 1).filter((day) => {
        const weekday = new Date(Date.UTC(2026, 4, day)).getUTCDay()
        return weekday !== 5 && weekday !== 6
      }),
      classify: false,
    })

    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'approved',
    })

    // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
    const lines = await createLeavePayCalculator().compute(
      { leaveRequestId: request.id, employmentContractId: month.contract.id },
      CTX,
    )
    const line = leaveLine(lines)
    // 8 × 500/248 = 16.129032… ⇒ 16.1290 at the line's 4 dp (PRD.md:1716, PD-393).
    expect(truncate(new Dec(line.exactAmount), 4).toString()).toBe('16.1290')
    expect(line.quantitySeconds, 'one leave day = the day’s roster hours (8 h)').toBe(8 * HOUR)
    // The 248 h denominator is load-bearing: ÷168 (the pattern's own hours) would give 23.8095.
    expect(truncate(new Dec(line.exactAmount), 4).toString()).not.toBe('23.8095')
  })
})
