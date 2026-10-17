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

describe('gate p5 · leave caps: annual is shortened; sick keeps the full absence', () => {
  it('annual caps at the balance while sick records its 0% excess without consuming extra balance', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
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
      if (type === leaveTypes.ANNUAL) {
        expect(approved.capped_at_balance, 'annual leave keeps the balance cap').toBe(true)
        expect(approved.request.days).toBe('5.00')
      } else {
        expect(approved.capped_at_balance, 'sick requests retain their full absence duration').toBe(false)
        expect(approved.request.days).toBe('10.00')
        expect((approved.request as unknown as Record<string, unknown>).unpaid_days).toBe('5.00')
      }
    }
  })

  // Sick leave records the full absence even when no paid entitlement remains.
  it('approves an exhausted sick request as 0% unpaid without driving the balance negative', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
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
    const approved = await createLeaveRequestService().decide(request.id, DECIDE, CTX)
    expect(approved.request.status).toBe('approved')
    expect(approved.request.days).toBe('10.00')
    expect((approved.request as unknown as Record<string, unknown>).entitlement_days_taken).toBe('0.00')
    expect((approved.request as unknown as Record<string, unknown>).unpaid_days).toBe('10.00')
    const { rows } = await ownerPool().query<{ status: string; days: string; available: string }>(
      `SELECT lr.status, lr.days::text AS days, lb.available::text AS available
         FROM leave_request lr
         JOIN leave_balance lb ON lb.person_id = lr.person_id AND lb.leave_type_id = lr.leave_type_id
        WHERE lr.id = $1`,
      [request.id],
    )
    expect(rows[0]?.status).toBe('approved')
    expect(rows[0]?.days).toBe('10.00')
    expect(rows[0]?.available).toBe('0.00')
  })
})
