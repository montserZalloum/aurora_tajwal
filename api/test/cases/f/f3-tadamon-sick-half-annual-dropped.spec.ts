import { describe, expect, it } from 'vitest'
import { Dec, truncate } from '@tajwal/contracts'
import type { EvaluatedLine } from '../../../src/money/payroll/index.js'
import { createLeavePayCalculator } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'

/**
 * Case **F3** — `cases/f/f3-tadamon-sick-half-annual-dropped.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:47` (§2.2, Group F):
 *
 *   > `f3-tadamon-sick-half-annual-dropped.spec.ts` | sick 50 % from day 1 as a site
 *   > deviation; annual **enters** gross (row 5 delta)
 *
 * `docs/requirements.md:541` (case F3): «Tadamon: sick ÷2; annual computed but **excluded
 * from gross**». The site deviation is a PROFILE parameter, not a second rule
 * (`spec.md:495`: «Tadamon's profile carries sick 50 % from day 1 … the shipped default for
 * any new site is full pay per statute, override logged»). The parameter is the
 * `leave_policy` template's `sick_tiers` (`packages/contracts/src/rules/templates/
 * leave_policy.ts:44-55`), whose statutory tier 1 is `100.00`; the Tadamon profile patches
 * it to `50.00`. The dropped-annual row is the corpus's row-5 delta:
 * `docs/PRD.md:2408` (§8.2 row 5) «Tadamon: annual leave computed then dropped from gross |
 * gross | system pays the omitted allowance».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeavePayCalculator()` throws
 *   `owedBy('LeavePayCalculator', 'P5-T08')`.
 * - **Reaches the writer.** The approved requests are the SUBJECT; both `leave_pay` lines are
 *   produced by the calculator. `seedPayslipFixture` is forbidden for `cases/f/*`.
 * - **Golden not from the SUT.** 50 % is the `leave_policy.sick_tiers` profile parameter;
 *   `salary ÷ days` is BR-10b (`requirements.md:311`).
 * - **Negative control is reachable.** Case 1 patches the tier and asserts 50 %, case 2 runs
 *   the same shape on the unpatched default and asserts 100 % — so a hard-coded 50 % fails.
 * - **Pins sourced.** gate.md:47; requirements.md:541; PRD.md:2408; leave_policy.ts:44-55.
 * - **Tenancy probe: N/A.** In-process calculator, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-f3',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-f3-tadamon',
}

function leaveLine(lines: readonly EvaluatedLine[], lineType: string): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === lineType)
  if (!line) throw new Error(`no ${lineType} line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

/** `truncate(exact, 4)` — the line's declared scale (INV-6). */
function amount4(exact: string): string {
  return truncate(new Dec(exact), 4).toString()
}

describe('F3 · Tadamon: sick 50 % from day 1 as a profile parameter; annual leave reaches gross', () => {
  it('a day-1 SICK request pays 50 % of the day value under the Tadamon profile', async () => {
    // The screen-level leave types are reference data; the DEVIATION is the rule parameter.
    await seedLeaveTypesFixture()
    await seedPayrollRuleLayer({
      parameters: {
        leave_policy: {
          // Tadamon's profile: sick half from day 1 (spec §6.5, customer decision).
          sick_tiers: [
            {
              sequence: 1,
              from_day: 1,
              to_day: 14,
              pay_percentage: '50.00',
              condition_kind: 'none',
              evidence_required: false,
            },
          ],
        },
      },
    })
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')

    const month = await seedPayrollMonthFixture({
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '560.0000',
      hoursPerDay: 8,
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-07-06',
      to: '2026-07-06',
      days: '1.00',
      status: 'approved',
    })

    // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
    const lines = await createLeavePayCalculator().compute(
      { leaveRequestId: request.id, employmentContractId: month.contract.id },
      CTX,
    )
    // One 8 h day at 560 ÷ 248 × 50 %: 8 × 560/248 = 18.064516…; half = 9.0322… (trunc 4).
    expect(amount4(leaveLine(lines, 'leave_pay').exactAmount)).toBe('9.0322')
  })

  it('the same day-1 SICK request pays 100 % on the unpatched statutory default (negative control)', async () => {
    await seedLeaveTypesFixture()
    await seedPayrollRuleLayer() // template default: tier 1 = 100 %
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')

    const month = await seedPayrollMonthFixture({
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '560.0000',
      hoursPerDay: 8,
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-07-06',
      to: '2026-07-06',
      days: '1.00',
      status: 'approved',
    })

    // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
    const lines = await createLeavePayCalculator().compute(
      { leaveRequestId: request.id, employmentContractId: month.contract.id },
      CTX,
    )
    expect(amount4(leaveLine(lines, 'leave_pay').exactAmount)).toBe('18.0645')
  })

  it('an approved ANNUAL request produces a leave_pay line — the file dropped it from gross (row 5)', async () => {
    await seedLeaveTypesFixture()
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const month = await seedPayrollMonthFixture({
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '560.0000',
      hoursPerDay: 8,
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-07-06',
      to: '2026-07-07',
      days: '2.00',
      status: 'approved',
    })

    // RED HERE: `LeavePayCalculator is not implemented yet — P5-T08 owes it`.
    const lines = await createLeavePayCalculator().compute(
      { leaveRequestId: request.id, employmentContractId: month.contract.id },
      CTX,
    )
    // The omitted allowance is produced, so the run's gross can include it (PRD §8.2 row 5).
    expect(lines.map((line) => line.lineType)).toContain('leave_pay')
  })
})
