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
 * Case **F2** — `cases/f/f2-phosphate-full-rate-cap-asymmetry.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:46` (§2.2, Group F):
 *
 *   > `f2-phosphate-full-rate-cap-asymmetry.spec.ts` | full rate reproduced; the cap is applied
 *   > to **both** annual and sick (asymmetry not reproduced, difference is bucket (c));
 *   > «تم إضافة 24 بدل وفاه» as a direct grant of 3 days
 *
 * `docs/requirements.md:540` (case F2): «Phosphate: sick/annual at **full** rate ÷240; annual
 * capped at balance, sick NOT; «تم إضافة 24 بدل وفاه» bereavement credit». The spec keeps the
 * corpus's full rate; the owner's G-84 ruling (16 Oct 2026) restores the corpus asymmetry —
 * annual capped, sick kept in full with the excess at 0% — superseding `spec.md:496` («Cap at balance for **all**
 * types symmetrically (`capped_at_balance = true` on the request, F2's asymmetry is not
 * reproduced)») and `leave_policy.cap_at_balance` defaults `true`
 * (`packages/contracts/src/rules/templates/leave_policy.ts:85`). `spec.md:496` also names the
 * direct grant: «bereavement is `direct_grant` (24 h = 3 days credit observed)».
 *
 * The seed's BEREAVEMENT type is the subject: `api/db/seed/p5/leave-types.ts` ships
 * `annual_entitlement_days = '3.00'`, `direct_grant = true`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeaveRequestService()` throws
 *   `owedBy('LeaveRequestService', 'P5-T08')`.
 * - **Reaches the writer.** `capped_at_balance` and `tier_applied` are written by the
 *   APPROVAL path; the fixture writes neither (`seedLeaveRequestFixture` leaves
 *   `tierApplied: []` on purpose). Reference rows (`leave_type`) are the subject, read
 *   directly, never asserted as a service output.
 * - **Golden not from the SUT.** The 100 % tier and the 3-day bereavement credit come from
 *   `leave_policy.sick_tiers` / the seed's BEREAVEMENT row, both cited above.
 * - **Negative control is reachable.** Case 2 seeds a balance SMALLER than the request, so
 *   the capped branch is reachable; case 1 seeds a balance larger than the request, so a
 *   blanket `capped_at_balance = true` fails.
 * - **Pins sourced.** gate.md:46; requirements.md:540; spec.md:496; leave_policy.ts:56-89.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-f2',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-f2-phosphate',
}

// No condition is stated: these are the unconditional tiers (PD-372, condition_kind null).
const DECIDE: DecideLeaveRequestInput = { note: null, document_key: null, condition_kind: null }

/** The percentage the approval wrote for day 1, read from the open `tier_applied` blob. */
function firstTierPct(tierApplied: readonly unknown[]): string {
  const first = tierApplied[0] as { pct?: string } | undefined
  if (first?.pct === undefined) {
    throw new Error(`no tier_applied[0].pct — the approval wrote ${JSON.stringify(tierApplied)}`)
  }
  return first.pct
}

describe('F2 · Phosphate: full rate on both types, symmetric cap, bereavement a 3-day direct grant', () => {
  it('ANNUAL and SICK are both approved at the full (100 %) tier', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      hoursPerDay: 8,
      workedDays: [], // The case isolates leave tiers; incidental attendance would now refuse sick approval.
      classify: false,
    })

    const requests = [
      { type: leaveTypes.ANNUAL, from: '2026-07-06', to: '2026-07-07' },
      { type: leaveTypes.SICK, from: '2026-07-13', to: '2026-07-14' },
    ] as const

    for (const request of requests) {
      if (request.type === undefined) throw new Error('seedLeaveTypesFixture returned no type id')
      const seeded = await seedLeaveRequestFixture({
        personId: month.person.id,
        contractId: month.contract.id,
        leaveTypeId: request.type,
        from: request.from,
        to: request.to,
        days: '2.00',
        status: 'requested',
      })
      // A balance larger than the request, so the cap is not what decides the tier.
      await seedLeaveBalanceFixture({
        personId: month.person.id,
        leaveTypeId: request.type,
        asOf: '2026-07-31',
        openingDays: '14.00',
        anchor: '2026-01-01',
      })

      // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
      const approved = await createLeaveRequestService().decide(seeded.id, DECIDE, CTX)
      expect(firstTierPct(approved.tier_applied), 'full rate — the site keeps the file’s 100 %').toBe('100.00')
      expect(approved.capped_at_balance, 'a 2-day request against a 14-day balance is not capped').toBe(false)
    }
  })

  it('annual is capped at the balance; sick keeps its duration with the excess at 0% (G-84)', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      hoursPerDay: 8,
      workedDays: [], // Keep the sick-tier case free of unrelated payroll-effective attendance.
      classify: false,
    })

    for (const type of [leaveTypes.ANNUAL, leaveTypes.SICK]) {
      if (type === undefined) throw new Error('seedLeaveTypesFixture returned no type id')
      // ONE day of balance (spec §2.7: balance is held in days).
      await seedLeaveBalanceFixture({
        personId: month.person.id,
        leaveTypeId: type,
        asOf: '2026-07-31',
        openingDays: '1.00',
        anchor: '2026-01-01',
      })
      const seeded = await seedLeaveRequestFixture({
        personId: month.person.id,
        contractId: month.contract.id,
        leaveTypeId: type,
        from: '2026-07-06',
        to: '2026-07-08',
        days: '3.00',
        status: 'requested',
      })

      // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
      const approved = await createLeaveRequestService().decide(seeded.id, DECIDE, CTX)
      if (type === leaveTypes.ANNUAL) {
        expect(approved.capped_at_balance, '3 annual days against a 1-day balance are capped').toBe(true)
        expect(approved.request.days, 'the credited days are the balance, not the request').toBe('1.00')
      } else {
        // Owner ruling 16 Oct 2026 (G-84) supersedes spec §2.7's symmetric cap for sick leave and
        // matches the corpus: the absence keeps its 3 days, 1 consumes the balance, 2 are 0%.
        const request = approved.request as unknown as Record<string, unknown>
        expect(approved.capped_at_balance, 'sick leave is never truncated at the balance').toBe(false)
        expect(approved.request.days).toBe('3.00')
        expect(request['entitlement_days_taken']).toBe('1.00')
        expect(request['unpaid_days']).toBe('2.00')
      }
    }
  })

  it('bereavement is a direct grant of 3 days (24 h) — no balance is consumed', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const bereavement = leaveTypes.BEREAVEMENT
    if (bereavement === undefined) throw new Error('seedLeaveTypesFixture returned no BEREAVEMENT id')

    // The direct-grant attribute is REFERENCE data (the subject): the seed's own row.
    const { rows } = await ownerPool().query<{ annual_entitlement_days: string; direct_grant: boolean }>(
      `SELECT annual_entitlement_days::text AS annual_entitlement_days, direct_grant
         FROM leave_type WHERE id = $1`,
      [bereavement],
    )
    expect(rows[0]?.direct_grant, '«تم إضافة 24 بدل وفاه» is a grant, not an accrual').toBe(true)
    expect(rows[0]?.annual_entitlement_days).toBe('3.00')

    const month = await seedPayrollMonthFixture({
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const seeded = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: bereavement,
      from: '2026-07-06',
      to: '2026-07-08',
      days: '3.00',
      status: 'requested',
    })

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(seeded.id, DECIDE, CTX)
    expect(approved.capped_at_balance, 'a direct grant is never capped at a balance').toBe(false)
    expect(approved.request.days).toBe('3.00')
  })
})
