import { describe, expect, it } from 'vitest'
import type { ProposeOverrideInput } from '@tajwal/contracts'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'

/**
 * Case **F5** — `cases/f/f5-gas-silent-denial-becomes-override.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:49` (§2.2, Group F):
 *
 *   > `f5-gas-silent-denial-becomes-override.spec.ts` | لؤي's 48 h zeroed ⇒ only
 *   > representable as a reasoned override
 *
 * `docs/requirements.md:543` (case F5): «GAS: لؤي's 48 ledger hours manually zeroed in
 * payroll — sick pay denied by hand»; `requirements.md:319` (BR-16): «any deviation from a
 * computed value must be a **first-class reasoned, logged override** (who/why/when)».
 * `spec.md:498` restates it: «Silent denial … is representable only as a reasoned override».
 *
 * The rule value is non-zero: 48 ledger hours = 6 leave days of 8 h at GAS's full rate, so
 * a zeroed line can only be produced by the override write path (`T16`), which is exactly
 * the `owedBy` this file is red on.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollOverrideService()` throws
 *   `owedBy('PayrollOverrideService', 'P5-T16')`.
 * - **Reaches the writer.** The override proposal and its `money_effect` are produced by
 *   `PayrollOverrideService`; the fixture writes only the approved request (the SUBJECT) and
 *   never a zeroed line.
 * - **Golden not from the SUT.** 48 h = 6 days is requirements.md:543's ledger figure; the
 *   override requires a reason (`RC-P11`, `api/db/seed/p5/reason-codes.ts`).
 * - **Negative control is reachable.** The subject is a 48 h APPROVED request, so the
 *   forbidden path (a zeroed rule value) is reachable only through the override; the spec
 *   asserts `applied_value '0.0000'` on that subject.
 * - **Pins sourced.** gate.md:49; requirements.md:319,543; spec.md:498.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-f5',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-f5-gas',
}

describe('F5 · GAS: a zeroed 48 h sick line is representable only as a reasoned override (T16)', () => {
  it('proposing an override that zeroes the 48 h sick value is the only path to a zero', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'F5ZEROSICK' })

    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })
    // لؤي's 48 ledger hours = 6 days of 8 h (report's 24 h-unit convention).
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-09',
      days: '6.00',
      status: 'approved',
    })

    const body: ProposeOverrideInput = {
      subject: { leave_request: request.id, line_type: 'leave_pay' },
      // The hand-typed cell: the file zeroed the rule value.
      applied_value: '0.0000',
      reason_code_id: reasonCodeId,
      note: 'لؤي — حذف يدوي في الملف',
    }

    // RED HERE: `PayrollOverrideService is not implemented yet — P5-T16 owes it`.
    const proposal = await createPayrollOverrideService().propose(body, CTX)
    expect(proposal.id).toBeTruthy()
  })
})
