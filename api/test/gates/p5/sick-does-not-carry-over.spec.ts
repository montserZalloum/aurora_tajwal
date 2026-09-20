import { describe, expect, it } from 'vitest'
import type { LeaveBalancesQuery } from '@tajwal/contracts'
import { createLeaveBalanceService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  seedLeaveBalanceFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'

/**
 * `gates/p5/sick-does-not-carry-over.spec.ts` — `gate.md:99` (§2.3):
 *
 *   > `… · sick-does-not-carry-over.spec.ts` | … ; caps; **lapse**
 *
 * `docs/PRD.md:1725` (§5.5.4): «**sick no — it lapses with the contract year by law**, while
 * the corpus wrongly carries an opening sick balance like an annual one».
 * `requirements.md:790` (§17): «**Sick leave does not carry over**; it lapses with the
 * contract year». `spec.md:496`: «annual carries over, **sick lapses with the contract
 * year**». Encoded as `leave_policy.sick_carries_over = false`
 * (`packages/contracts/src/rules/templates/leave_policy.ts:83`) and the seed's
 * `leave_type.expires_with_contract_year` (SICK `true`, ANNUAL `false`;
 * `api/db/seed/p5/leave-types.ts`). `DD-15` fixes the window at `per_contract_year`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeaveBalanceService()` throws
 *   `owedBy('LeaveBalanceService', 'P5-T08')`.
 * - **Reaches the writer.** The balance rows are the SUBJECT; the LAPSED availability is the
 *   service's projection, not a column the fixture wrote.
 * - **Golden not from the SUT.** «sick lapses / annual carries» is PRD.md:1725 and
 *   requirements.md:790; the 2025 anchor is a full contract year before the May 2026 as-of.
 * - **Negative control is reachable.** The ANNUAL row is seeded identically but must NOT
 *   lapse — a blanket «expire every balance» fails that half.
 * - **Pins sourced.** gate.md:99; PRD.md:1725; requirements.md:790; spec.md:496; DD-15.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const AS_OF = '2026-05-31'

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-sick-lapse',
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['payroll.leave.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p5 · sick-does-not-carry-over: the balance lapses with the contract year, annual does not', () => {
  it('a SICK balance anchored in the previous contract year reads 0.00; ANNUAL keeps its 14.00', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    const sick = leaveTypes.SICK
    if (annual === undefined || sick === undefined) {
      throw new Error('seedLeaveTypesFixture returned no ANNUAL/SICK id')
    }
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })
    // Both balances were opened one contract year before the as-of.
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: sick,
      asOf: AS_OF,
      openingDays: '14.00',
      anchor: '2025-01-01',
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id,
      leaveTypeId: annual,
      asOf: AS_OF,
      openingDays: '14.00',
      anchor: '2025-01-01',
    })

    const query: LeaveBalancesQuery = { person: month.person.id, as_of: AS_OF, page: 1, limit: 50 }
    // RED HERE: `LeaveBalanceService is not implemented yet — P5-T08 owes it`.
    const balances = await createLeaveBalanceService().list(await readerContext(AS_OF), query)

    const byType = new Map(balances.rows.map((row) => [row.leave_type_id, row]))
    expect(byType.get(sick)?.available, 'sick lapses with the contract year').toBe('0.00')
    expect(byType.get(annual)?.available, 'annual carries over').toBe('14.00')
  })
})
