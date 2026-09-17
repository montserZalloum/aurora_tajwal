import { describe, expect, it } from 'vitest'
import type { DecideLeaveRequestInput } from '@tajwal/contracts'
import { createLeaveRequestService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedLeaveBalanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/leave-cap-symmetric.spec.ts` — `gate.md:99` (§2.3):
 *
 *   > `… · leave-cap-symmetric.spec.ts` | … ; caps; lapse
 *
 * `docs/PRD.md:1731` (§5.5.4): «**Caps apply symmetrically to all types** (§7-12) —
 * Phosphate caps annual but not sick, an asymmetry rather than a policy».
 * `requirements.md:309` (BR-10): «cap at balance for **all** types symmetrically (Phosphate
 * caps annual but not sick — an asymmetry, not a policy)». `spec.md:496`: «Cap at balance for
 * **all** types symmetrically (`capped_at_balance = true` on the request, F2's asymmetry is
 * not reproduced)», encoded as `leave_policy.cap_at_balance` (`leave_policy.ts:85`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeaveRequestService()` throws
 *   `owedBy('LeaveRequestService', 'P5-T08')`.
 * - **Reaches the writer.** `capped_at_balance` and the credited `days` are written by
 *   `decide()`; the fixture seeds only the balance and the request (SUBJECT).
 * - **Golden not from the SUT.** «cap at balance for all types» is PRD.md:1731 /
 *   requirements.md:309; 5 days is the seeded balance.
 * - **Negative control is reachable.** The request is 10 days against a 5-day balance, so an
 *   uncapped path would credit 10.00 — the failing reading this case exists for.
 * - **Pins sourced.** gate.md:99; PRD.md:1731; requirements.md:309; spec.md:496;
 *   leave_policy.ts:85.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-leave-cap',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'p5-gate-leave-cap',
}

// No condition is stated: the cap is on the unconditional tier ladder (PD-372).
const DECIDE: DecideLeaveRequestInput = { note: null, document_key: null, condition_kind: null }

describe('gate p5 · leave-cap-symmetric: the cap at balance applies to every leave type', () => {
  it('ANNUAL and SICK are both capped: a 10-day request against a 5-day balance credits 5.00', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })

    for (const type of [leaveTypes.ANNUAL, leaveTypes.SICK]) {
      if (type === undefined) throw new Error('seedLeaveTypesFixture returned no type id')
      await seedLeaveBalanceFixture({
        personId: month.person.id,
        leaveTypeId: type,
        asOf: '2026-05-31',
        openingDays: '5.00',
        anchor: '2026-01-01',
      })
      const request = await seedLeaveRequestFixture({
        personId: month.person.id,
        contractId: month.contract.id,
        leaveTypeId: type,
        from: '2026-05-04',
        to: '2026-05-13',
        days: '10.00',
        status: 'requested',
      })

      // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
      const approved = await createLeaveRequestService().decide(request.id, DECIDE, CTX)
      expect(approved.capped_at_balance, 'every type is capped — the file’s asymmetry is not reproduced').toBe(true)
      expect(approved.request.days, 'the credited days are the balance').toBe('5.00')
    }
  })

  // P5-FIX-13 (gate walk, item 4): a request whose available balance is ZERO cannot be
  // credited — `leave_request.days` has `CHECK (days > 0)` (0506:130) and the approve
  // wrote 0.00, so the route answered 500. The decision is the operator's (reject, or an
  // unpaid type), never a silent zero-day approval: 409 `LeaveBalanceExhausted` naming
  // the available figure (PD-422).
  it('a request on an EXHAUSTED balance is refused 409 with the available figure, never approved at zero days', async () => {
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
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: sick,
      asOf: '2026-05-31',
      openingDays: '0.00',
      anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-13',
      days: '10.00',
      status: 'requested',
    })
    await expect(createLeaveRequestService().decide(request.id, DECIDE, CTX)).rejects.toMatchObject({
      status: 409,
      code: 'LeaveBalanceExhausted',
    })
    const { rows } = await ownerPool().query<{ status: string; days: string }>(
      `SELECT status, days::text AS days FROM leave_request WHERE id = $1`,
      [request.id],
    )
    expect(rows[0]?.status, 'the request stays requested').toBe('requested')
    expect(rows[0]?.days).toBe('10.00')
  })
})
