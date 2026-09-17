import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **G5** — `cases/g/g5-pots-diverge-both-ways-warnings.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:58` (§2.2, Group G):
 *
 *   > `g5-pots-diverge-both-ways-warnings.spec.ts` | 600 of 1,000; 300 of 1,280; 1,000 of
 *   > 900 ⇒ warnings requiring reasons, no silent money
 *
 * `docs/requirements.md:554` (case G5): «Registered pots ≠ salary in both directions: Hussam
 * 600-of-1000; عمر السكري 300-of-1280; معتز 1000-of-900 | person-level pot».
 * `requirements.md:306` (BR-9d) and `spec.md:527`: «pot ≠ actual pay in either direction ⇒
 * warning REQUIRING a reason». The vocabulary is `SS_POT_WARNINGS`
 * (`packages/contracts/src/payroll/enums.ts:216-221`): `pot_below_actual` / `pot_above_actual`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`; the run's person-level pass writes
 *   `ss_assessment` (spec §2.1, T10's assessment).
 * - **Reaches the writer.** The three persons' salaries and registered pots are the SUBJECT;
 *   the `pot_warning` column is produced by the run, never seeded.
 * - **Golden not from the SUT.** 600/1,000, 300/1,280 and 1,000/900 are requirements.md:554.
 * - **Negative control is reachable.** Case 1's pot is BELOW actual and case 3's is ABOVE, so
 *   a warning that only fired one way would fail; a matching pot would answer `none`.
 * - **Pins sourced.** gate.md:58; requirements.md:306,554; spec.md:525-527; enums.ts:216-221.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g5',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g5-pots',
}

const POTS = [
  { salary: '1000.0000', registered: '600.0000', warning: 'pot_below_actual' },
  { salary: '1280.0000', registered: '300.0000', warning: 'pot_below_actual' },
  { salary: '900.0000', registered: '1000.0000', warning: 'pot_above_actual' },
] as const

describe('G5 · registered pots diverging from actual pay raise warnings requiring reasons', () => {
  it('three persons, both directions: the warning names the direction and awaits a reason', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const personIds: string[] = []
    for (const pot of POTS) {
      const month = await seedPayrollMonthFixture({
        period: '2026-05',
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: pot.salary,
        hoursPerDay: 8,
        ssEnrolled: true,
        ssRegisteredWage: pot.registered,
        org,
        departmentId: org.openDepartmentId,
      })
      personIds.push(month.person.id)
    }
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: '2026-05',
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

    const { rows } = await ownerPool().query<{
      person_id: string
      pot_warning: string
      warning_reason_code_id: string | null
    }>(
      `SELECT person_id, pot_warning, warning_reason_code_id
         FROM ss_assessment WHERE year_month = '2026-05' AND person_id = ANY($1::text[])
        ORDER BY person_id`,
      [personIds],
    )
    const byPerson = new Map(rows.map((row) => [row.person_id, row]))
    POTS.forEach((pot, index) => {
      const row = byPerson.get(personIds[index] ?? '')
      expect(row?.pot_warning, `pot ${pot.registered} of ${pot.salary}`).toBe(pot.warning)
      expect(row?.warning_reason_code_id, 'a warning is not silent — it needs a reason').toBeNull()
    })
  })
})
