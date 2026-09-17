import { describe, expect, it } from 'vitest'
import type { DecideLeaveRequestInput } from '@tajwal/contracts'
import { createLeaveRequestService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'

/**
 * `gates/p5/leave-tiers-conditional.spec.ts` — `gate.md:99` (§2.3):
 *
 *   > `leave-tiers-conditional.spec.ts` … | day 20 unhospitalised ≠ 100 %; salary/31, /14,
 *   > /16; caps; lapse
 *
 * `docs/PRD.md:1727` (§5.5.4 v1.1) is the rule this file exists for: «tiers 2 and 3 are
 * **conditions, not day ranges** … an employee on sick day 20 with no hospitalisation and no
 * committee referral is paid full salary, up to 28 days per case. `leave_tier` now carries
 * `condition_kind` … and contiguity is asserted **within each condition**». `spec.md:176-181`
 * and `spec.md:495` repeat it. The `leave_policy` template's `sick_tiers`
 * (`packages/contracts/src/rules/templates/leave_policy.ts:44-81`) ships the statutory three:
 * `(1, 1–14, 100 %, none)`, `(2, 15–28, 100 %, hospitalised)`,
 * `(3, 15–28, 50 %, medical_committee)`. §17 (`requirements.md:789`) is the statute:
 * «14 days per year at full pay … extendable by 14 further days at **full** pay if
 * hospitalised, or 14 at **half** pay … on an approved medical committee's report».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeaveRequestService()` throws
 *   `owedBy('LeaveRequestService', 'P5-T08')`.
 * - **Reaches the writer.** The prior approved request and the new one are the SUBJECT;
 *   `tier_applied` is written by `decide()`, never by the fixture (its default is `[]`).
 * - **Golden not from the SUT.** 100 %/50 %/0 % and the day-20 boundary are PRD §5.5.4 and
 *   the `sick_tiers` parameter above.
 * - **Negative control is reachable.** The day-20 request is real in all three cases; only
 *   the evidence differs, so a service that pays 100 % unconditionally fails case 1 and one
 *   that pays 0 % unconditionally fails case 2.
 * - **Pins sourced.** gate.md:99; PRD.md:1727; spec.md:176-181,495; leave_policy.ts:44-81;
 *   requirements.md:789 (§17); PD-372 (the approval STATES the condition).
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * PD-372 (`packages/contracts/src/payroll/leave.ts:156-161`): an approval STATES the
 * `condition_kind` its evidence supports — `'hospitalised'`, `'medical_committee'`, or `null`
 * for the unconditional tiers — and `document_key` is the evidence; the mapping is never a
 * filename guess. An evidence-requiring condition without a document is refused 422.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-leave-tiers',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'p5-gate-leave-tiers',
}

/** The tier that applied on the second leave day (index 1) — day 20 of the ladder. */
function day(tierApplied: readonly unknown[], index: number): { pct?: string } {
  const entry = tierApplied[index] as { pct?: string } | undefined
  if (entry?.pct === undefined) {
    throw new Error(`no tier_applied[${index}] — the approval wrote ${JSON.stringify(tierApplied)}`)
  }
  return entry
}

describe('gate p5 · leave-tiers-conditional: sick day 20 is conditional, never unconditional 100 %', () => {
  it('day 20 with NO hospitalisation evidence pays 0 % (not 100 %)', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })
    // 19 days earlier in the contract year, so the new request starts at sick day 20.
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const day20 = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // No condition is stated and no evidence supplied: the day-20 tier is the unconditional
    // `none` ladder, which ends at day 14 (PD-372).
    const decide: DecideLeaveRequestInput = { note: null, document_key: null, condition_kind: null }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(day20.id, decide, CTX)
    expect(day(approved.tier_applied, 1).pct, 'day 20 unhospitalised has no tier').toBe('0.00')
  })

  it('day 20 WITH hospitalisation evidence pays 100 %', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const day20 = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // The approver STATES hospitalisation and supplies its evidence (PD-372).
    const decide: DecideLeaveRequestInput = {
      note: null,
      document_key: 'p5-hospital-report',
      condition_kind: 'hospitalised',
    }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(day20.id, decide, CTX)
    expect(day(approved.tier_applied, 1).pct, 'hospitalised day 20 is full pay').toBe('100.00')
  })

  it('day 20 BY medical committee pays 50 %', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const day20 = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // The approver STATES the medical-committee condition and supplies its evidence (PD-372).
    const decide: DecideLeaveRequestInput = {
      note: null,
      document_key: 'p5-medical-committee-report',
      condition_kind: 'medical_committee',
    }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(day20.id, decide, CTX)
    expect(day(approved.tier_applied, 1).pct, 'the committee tranche is half pay').toBe('50.00')
  })

  it('an evidence-requiring condition with NO document is refused 422 (PD-372)', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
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
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // `hospitalised` requires evidence; `document_key: null` is the refusal (PD-372).
    const decide: DecideLeaveRequestInput = {
      note: null,
      document_key: null,
      condition_kind: 'hospitalised',
    }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it` (observed
    // through the 422 pin — the service's refusal is a contracts 422-class DomainError).
    await expect(createLeaveRequestService().decide(request.id, decide, CTX)).rejects.toMatchObject({
      status: 422,
      code: 'ValidationFailed',
    })
  })
})
