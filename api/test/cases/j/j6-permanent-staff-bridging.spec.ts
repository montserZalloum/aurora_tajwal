import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **J6** — `cases/j/j6-permanent-staff-bridging.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:90` (§2.2, Group J):
 *
 *   > `j6-permanent-staff-bridging.spec.ts` | 69 «دائم» rows: their cycle days count toward
 *   > home-file SS thresholds automatically
 *
 * `docs/requirements.md:592` (case J6): «69 «دائم» permanent staff inside the shutdown;
 * their days feed home-file SS thresholds manually»; `requirements.md:304` (BR-9b): days are
 * aggregated **per person across every site, statement and cycle in the calendar month**
 * before any threshold, and «cannot be configured off». `spec.md:241-246` fixes the count as
 * `COUNT(DISTINCT (person_id, entry_date))`, and `spec.md:518` says a free-date cycle's half
 * counts toward its calendar month (`BR-19(3)`). This is case **G2**'s rule through a cycle.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`; the SS pass that writes `ss_assessment` is the
 *   run's (T10 inside T05's job). Labelled `RED HERE`.
 * - **Reaches the writer.** The `ss_assessment` row is the run's output; the fixture seeds
 *   the home month's five days, the cycle statement's seven days and the participation.
 * - **Golden not from the SUT.** 5 + 7 = 12 is case G2/BR-9b's own arithmetic
 *   (`requirements.md:304,551`); the count is DISTINCT (`spec.md:241-246`). `requirements.md:551`
 *   is the corpus witness (صالح البزايعه 5 + 7 = 12).
 * - **Negative control is reachable.** The two statements' days are DISJOINT, so a SUM of
 *   per-contract counts (4 + 7 if read twice, or 62 in 31 days) is the failing reading —
 *   `requirements.md:1778`'s own «8 real days scored 16» defect.
 * - **Pins sourced.** BR-9b (`requirements.md:304`), case J6 (`requirements.md:592`),
 *   `COUNT(DISTINCT)` (`spec.md:241-246`), cycle half → calendar month (`spec.md:518`).
 * - **Tenancy probe: N/A.** In-process run, no route.
 *
 * PD-147: the world is built inside ONE `it()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-j6',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-j6-permanent-bridging',
}

describe('J6 · a «دائم» person’s cycle days bridge into the home month’s SS distinct-day count (BR-9b)', () => {
  it('5 home days + 7 cycle days = 12 distinct person-days, not a sum of statements', async () => {
    await seedPayrollRuleLayer()
    // The home monthly contract: five distinct days in May.
    const home = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [1, 2, 3, 4, 5],
      ssRegisteredWage: '600.0000',
      ssEnrolled: true,
    })
    // The cycle statement: the same person, seven more distinct days at another site.
    const cycleOrg = await seedOrgFixture({ n: 2 })
    const cycleContract = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '20.0000',
      personId: home.person.id,
      org: cycleOrg,
      departmentId: cycleOrg.openDepartmentId,
      workedDays: [10, 11, 12, 13, 14, 15, 16],
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      participants: [
        { contractId: cycleContract.contract.id, personId: home.person.id, routing: 'direct' },
      ],
    })
    expect(cycle.id).toBeTruthy()

    const period = await seedAccountingPeriodFixture({
      departmentId: home.department.id,
      yearMonth: '2026-05',
    })

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')`.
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
      `SELECT aggregated_days FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [home.person.id],
    )
    expect(rows[0]?.aggregated_days, '5 GAS days + 7 shutdown days = 12 distinct').toBe(12)
  })
})
