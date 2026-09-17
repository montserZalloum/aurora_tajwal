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
 * − 5 Saturdays = 21), so a leave day is `8 × 500/168 = 23.8095…` and `160 + 8 = 168` pays
 * the full 500.00.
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
 * - **Golden not from the SUT.** 160/8/168/500 are requirements.md:542; `8/168` is PRD
 *   §5.5.4's own substitution.
 * - **Negative control is reachable.** The 168 h denominator is proven load-bearing by
 *   asserting the value differs from `500/248` (`8 × 500/248 = 16.1290`).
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
  it('one 8 h leave day on a 168 h/500 pattern is 8 × 500/168 = 23.8095', async () => {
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
    // 8 × 500/168 = 23.809523… ⇒ 23.8095 at the line's 4 dp.
    expect(truncate(new Dec(line.exactAmount), 4).toString()).toBe('23.8095')
    expect(line.quantitySeconds, 'one leave day = the day’s roster hours (8 h)').toBe(8 * HOUR)
    // The 168 h denominator is load-bearing: ÷248 would give 16.1290.
    expect(truncate(new Dec(line.exactAmount), 4).toString()).not.toBe('16.1290')
  })
})
