import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/ss-distinct-days-two-contracts.spec.ts` — `gate.md:101` (§2.3):
 *
 *   > `ss-distinct-days-two-contracts.spec.ts` · `ss-reservation-when-primary-period-unrun.spec.ts`
 *   > · `ss-pot-warning-requires-reason.spec.ts` · `ss-ceiling-2026-3733.spec.ts` | 8 real
 *   > days = 8; reservation visible then posted; warnings; the ceiling row
 *
 * `docs/PRD.md:1778` (§5.5.6 v1.1) is the defect this file closes: «v1.0 wrote `Σ attendance
 * days` — a *sum*, not a set … the case that costs is a man who worked **8 real days on two
 * contracts**, scored 16, and crossed a statutory threshold he does not meet». `spec.md:241-246`
 * fixes the count as `COUNT(DISTINCT (person_id, entry_date))`; `requirements.md:304` (BR-9b)
 * makes it architecture.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` (the run writes `ss_assessment`).
 * - **Reaches the writer.** The two contracts and their records are the SUBJECT; the single
 *   `aggregated_days` value is the run's, read back through `ownerPool()`.
 * - **Golden not from the SUT.** 8 is PRD.md:1778's own figure; 4 + 4 disjoint days is the
 *   fixture's construction.
 * - **Negative control is reachable.** The two contracts' days are DISJOINT, so a SUM would
 *   answer 16 — the exact defect — and only DISTINCT gives 8.
 * - **Pins sourced.** gate.md:101; PRD.md:1778; requirements.md:304; spec.md:241-246.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-ss-distinct',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-ss-distinct',
}

describe('gate p5 · ss-distinct-days-two-contracts: 8 real days on two contracts is 8, never 16', () => {
  it('a person on two concurrent contracts with disjoint days aggregates to 8 distinct days', async () => {
    await seedPayrollRuleLayer()
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '20.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
      // Four days on statement one.
      workedDays: [1, 2, 3, 4],
    })
    // The second contract is at ANOTHER post: the exclusion constraint keys on
    // (person, site, department, title), so the default org cannot be reused (23P01).
    const secondOrg = await seedOrgFixture({ n: 2 })
    await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '18.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
      personId: first.person.id,
      org: secondOrg,
      departmentId: secondOrg.openDepartmentId,
      // Four OTHER days on statement two — 8 real days in total, not 16.
      workedDays: [10, 11, 12, 13],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: first.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollComputeJobHandler().handle({
      run_id: started.run_id,
      actor_id: CTX.actorId,
      actor_role: CTX.actorRole,
      realm: 'staff',
      request_id: CTX.requestId,
    })

    const { rows } = await ownerPool().query<{ aggregated_days: number }>(
      `SELECT aggregated_days FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
      [first.person.id, P5_PERIOD_MAY],
    )
    expect(rows[0]?.aggregated_days, 'DISTINCT person-days, not a Σ of per-contract counts').toBe(8)
  })
})
