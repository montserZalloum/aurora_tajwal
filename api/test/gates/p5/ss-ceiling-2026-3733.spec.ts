import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedSsWageBoundFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/ss-ceiling-2026-3733.spec.ts` — `gate.md:101` (§2.3):
 *
 *   > … · `ss-pot-warning-requires-reason.spec.ts` · **`ss-ceiling-2026-3733.spec.ts`** |
 *   > … ; warnings; **the ceiling row**
 *
 * `docs/PRD.md:1762-1764` (§5.5.6): «pot := person.ss_registered_wage, validated against
 * effective-dated bounds (**ceiling 3,733 JOD for 2026**; 3,668 in 2025, indexed annually);
 * employee_share := pot × 7.5 %». `requirements.md:306` (BR-9d) and `requirements.md:783`
 * (§17) carry the same figure, sourced to the SSC. The seed is
 * `api/db/seed/p5/ss-bounds.ts:30-31` (2025 = 3,668.0000, 2026 = 3,733.0000,
 * `confirmed = false`). `spec.md:250` names the column: `ceiling_applied NUMERIC(18,4)`.
 *
 * Arithmetic, shown: `ceiling_applied = MIN(pot, 3,733) = 3,733.0000`;
 * `employee_share = 3,733.0000 × 7.5 % = 279.9750`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The 4,000.00 registered pot is the SUBJECT; `ceiling_applied` and
 *   `employee_share` are the run's outputs, read back through `ownerPool()`.
 * - **Golden not from the SUT.** 3,733 and 7.5 % are requirements.md:306,783 and
 *   common.ts:133; the pot (4,000) is this case's input.
 * - **Negative control is reachable.** The pot is ABOVE the ceiling, so a run that skipped the
 *   bound would answer 4,000.00 / 300.0000 — the failing reading this case exists for.
 * - **Pins sourced.** gate.md:101; PRD.md:1762-1764; requirements.md:306,783; spec.md:250;
 *   ss-bounds.ts:30-31.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-ss-ceiling',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-ss-ceiling',
}

describe('gate p5 · ss-ceiling-2026-3733: a pot above the 2026 ceiling is cut to 3,733.0000', () => {
  it('pot 4,000.00 ⇒ ceiling_applied 3,733.0000 and employee_share 279.9750', async () => {
    await seedPayrollRuleLayer()
    await seedSsWageBoundFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '4000.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '4000.0000',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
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

    const { rows } = await ownerPool().query<{
      pot: string
      ceiling_applied: string | null
      employee_share: string | null
      pot_warning: string
    }>(
      `SELECT pot::text AS pot, ceiling_applied::text AS ceiling_applied,
              employee_share::text AS employee_share, pot_warning
         FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    const row = rows[0]
    expect(row?.pot, 'the registered pot is kept as the input').toBe('4000.0000')
    expect(row?.ceiling_applied, 'the 2026 ceiling caps the pot').toBe('3733.0000')
    // 3,733.0000 × 7.5 % = 279.9750
    expect(row?.employee_share).toBe('279.9750')
    expect(row?.pot_warning).toBe('pot_above_ceiling')
  })
})
