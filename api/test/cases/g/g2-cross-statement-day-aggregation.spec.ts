import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **G2** — `cases/g/g2-cross-statement-day-aggregation.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:55` (§2.2, Group G):
 *
 *   > `g2-cross-statement-day-aggregation.spec.ts` | صالح البزايعه: 5 GAS days + 7 shutdown
 *   > days = 12 distinct; يوسف 7 + 2 = 9
 *
 * `docs/requirements.md:551` (case G2): «صالح البزايعه deducted at 5 GAS days (has 7 shutdown
 * days same month); يوسف at 7 (2 April shutdown days) | cross-statement day aggregation,
 * manual». `requirements.md:304` (BR-9b): «attendance days are summed **per person across
 * every site, statement and cycle in the calendar month** before any threshold is
 * evaluated». `spec.md:241-246` (v1.1) fixes the count as
 * `COUNT(DISTINCT (person_id, entry_date))`, not a SUM.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`; the run's person-level pass is the writer of
 *   `ss_assessment` (spec §2.1, T10's assessment).
 * - **Reaches the writer.** The two contracts and their records are the SUBJECT; the single
 *   `ss_assessment` row is produced by the run and read back via `ownerPool()`.
 * - **Golden not from the SUT.** 5 + 7 = 12 and 7 + 2 = 9 are requirements.md:551.
 * - **Negative control is reachable.** The two contracts' days are DISJOINT by
 *   construction, so a SUM of per-contract counts (12 vs 24 for صالح) is the failing reading
 *   — the fixture does not pre-bless the answer.
 * - **Pins sourced.** gate.md:55; requirements.md:304,551; spec.md:241-246.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g2',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g2-aggregation',
}

type TwoContractWorld = { personId: string; primaryDepartmentId: string }

/**
 * One person, two live contracts at two sites, disjoint attendance days in the same month.
 * The days are the case's two statements (GAS + shutdown).
 */
async function seedTwoStatementMonth(daysA: readonly number[], daysB: readonly number[]): Promise<TwoContractWorld> {
  const first = await seedPayrollMonthFixture({
    period: '2026-05',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '20.0000',
    hoursPerDay: 8,
    workedDays: daysA,
  })
  // The second statement: a second contract for the SAME person at ANOTHER site (the post is
  // part of the exclusion constraint, so a distinct org is required, not optional).
  const secondOrg = await seedOrgFixture({ n: 2 })
  await seedPayrollMonthFixture({
    period: '2026-05',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '18.0000',
    hoursPerDay: 8,
    personId: first.person.id,
    org: secondOrg,
    departmentId: secondOrg.openDepartmentId,
    workedDays: daysB,
  })
  return { personId: first.person.id, primaryDepartmentId: first.department.id }
}

async function runAndReadDays(personId: string, departmentId: string): Promise<number | undefined> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: '2026-05' })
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
    `SELECT aggregated_days FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
    [personId],
  )
  return rows[0]?.aggregated_days
}

describe('G2 · SS days aggregate across statements before any threshold (BR-9b)', () => {
  it('صالح البزايعه: 5 GAS days + 7 shutdown days = 12 distinct', async () => {
    await seedPayrollRuleLayer()
    const world = await seedTwoStatementMonth([1, 2, 3, 4, 5], [10, 11, 12, 13, 14, 15, 16])
    expect(await runAndReadDays(world.personId, world.primaryDepartmentId)).toBe(12)
  })

  it('يوسف: 7 + 2 = 9 distinct', async () => {
    await seedPayrollRuleLayer()
    const world = await seedTwoStatementMonth([1, 2, 3, 4, 5, 6, 7], [12, 13])
    expect(await runAndReadDays(world.personId, world.primaryDepartmentId)).toBe(9)
  })
})
