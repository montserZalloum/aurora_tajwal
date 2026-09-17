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
 * `gates/p5/leave-day-value-is-roster-hours.spec.ts` — `gate.md:99` (§2.3):
 *
 *   > `leave-day-value-is-roster-hours.spec.ts` … | day 20 unhospitalised ≠ 100 %;
 *   > **salary/31, /14, /16**; caps; lapse
 *
 * `docs/PRD.md:1712-1719` (§5.5.4) is the table this file asserts, one row per substitution:
 *
 *   | Monthly, 8 h day | `8 × salary/248` | `salary/31` — a full day ✓ |
 *   | Shifts, 12 h day, المطلوب 168 | `12 × salary/168` | `salary/14` … |
 *   | Golden 16 h guard at 256 | `16 × salary/256` | `salary/16` ✓ |
 *
 * `requirements.md:311` (BR-10b) states the one formula: «that day's roster hours × the
 * employee's own basic hourly rate × the tier percentage». `spec.md:494` restates it.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeavePayCalculator()` throws
 *   `owedBy('LeavePayCalculator', 'P5-T08')`.
 * - **Reaches the writer.** The approved request and the month's roster are the SUBJECT; the
 *   `leave_pay` line is the calculator's output. `seedPayslipFixture` is not used.
 * - **Golden not from the SUT.** 600/31, 560/14 and 640/16 are PRD §5.5.4's substitutions;
 *   the denominators 248/168/256 are the months' own roster hours.
 * - **Negative control is reachable.** Each case's roster is built so the denominator is the
 *   asserted one; a hard-coded `÷248` would fail the 12 h and 16 h cases.
 * - **Pins sourced.** gate.md:99; PRD.md:1712-1719; requirements.md:311; spec.md:493-495.
 * - **Tenancy probe: N/A.** In-process calculator, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-leave-day-value',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-leave-day-value',
}

function leaveLine(lines: readonly EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === 'leave_pay')
  if (!line) throw new Error(`no leave_pay line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

function amount4(exact: string): string {
  return truncate(new Dec(exact), 4).toString()
}

describe('gate p5 · leave-day-value-is-roster-hours: one day = the day’s roster hours × basic hourly', () => {
  it('monthly 8 h at 600 ⇒ salary/31 = 19.3548', async () => {
    // PD-384: the pay model is the resolved rule's code — the layer is the SUBJECT.
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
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
    // 8 × 600/248 = 600/31 = 19.354838… ⇒ 19.3548
    expect(amount4(line.exactAmount)).toBe('19.3548')
    expect(line.quantitySeconds).toBe(8 * HOUR)
  })

  it('shifts 12 h at المطلوب 168 ⇒ salary/14 = 40.0000', async () => {
    // PD-384: the pay model is the resolved rule's code — the layer is the SUBJECT.
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    // May 2026 with Mon/Tue/Wed/Fri rest leaves 14 work days × 12 h = 168 = المطلوب.
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شفتات',
      payRateKind: 'monthly',
      payRate: '560.0000',
      hoursPerDay: 12,
      restWeekdays: [1, 2, 3, 5],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-07',
      to: '2026-05-07',
      days: '1.00',
      status: 'approved',
    })

    // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
    const lines = await createLeavePayCalculator().compute(
      { leaveRequestId: request.id, employmentContractId: month.contract.id },
      CTX,
    )
    const line = leaveLine(lines)
    // 12 × 560/168 = 560/14 = 40.0000
    expect(amount4(line.exactAmount)).toBe('40.0000')
    expect(line.quantitySeconds).toBe(12 * HOUR)
  })

  it('16 h guard at المطلوب 256 ⇒ salary/16 = 40.0000', async () => {
    // PD-384: the pay model is the resolved rule's code — the layer is the SUBJECT.
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    // June 2026 with Mon/Tue/Thu rest leaves 16 work days × 16 h = 256 = المطلوب.
    const month = await seedPayrollMonthFixture({
      period: '2026-06',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '640.0000',
      hoursPerDay: 16,
      restWeekdays: [1, 2, 4],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-06-03', // a Wednesday work day
      to: '2026-06-03',
      days: '1.00',
      status: 'approved',
    })

    // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
    const lines = await createLeavePayCalculator().compute(
      { leaveRequestId: request.id, employmentContractId: month.contract.id },
      CTX,
    )
    const line = leaveLine(lines)
    // 16 × 640/256 = 640/16 = 40.0000
    expect(amount4(line.exactAmount)).toBe('40.0000')
    expect(line.quantitySeconds).toBe(16 * HOUR)
  })
})
