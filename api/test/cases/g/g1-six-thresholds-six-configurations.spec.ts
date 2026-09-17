import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedAccountingPeriodFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **G1** — `cases/g/g1-six-thresholds-six-configurations.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:54` (§2.2, Group G):
 *
 *   > `g1-six-thresholds-six-configurations.spec.ts` | `>16 / ≥16 / >15 / ≥14 / >8 / ≥8`
 *   > are profile parameters; the statutory default is `by_employment_type`
 *
 * `docs/requirements.md:550` (case G1) lists the six coded variants; `requirements.md:303`
 * (BR-9a) makes them six SITE CONFIGURATIONS, not six rules; `spec.md:539` says «Six
 * threshold variants (G1) are six **site configurations** of `ss_policy` only where a site
 * genuinely deviates; the statutory `by_employment_type` is the shipped default». The
 * parameters are `ss_policy`'s `threshold_operator` (`gte`/`gt`) and `day_threshold`
 * (`packages/contracts/src/rules/templates/ss_policy.ts:29-32`), whose defaults are
 * `by_employment_type`, 16, `gte`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` — the run's person-level pass is the writer of
 *   `ss_assessment` (spec §2.1), and T10 lands the assessment it calls.
 * - **Reaches the writer.** The month fixture seeds the attendance (the SUBJECT); the
 *   `ss_assessment` row is read back through `ownerPool()` and produced by the run.
 * - **Golden not from the SUT.** The six (operator, threshold) pairs are requirements.md:550;
 *   `gte`/`gt` are the template's own enum.
 * - **Negative control is reachable.** Each case seeds EXACTLY the boundary day count, so
 *   both arms of the operator are exercised (`>16` at 16 fails, `≥16` at 16 covers).
 * - **Pins sourced.** gate.md:54; requirements.md:303,550; spec.md:539; ss_policy.ts:29-32.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g1',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g1-thresholds',
}

const OPERATORS = [
  { operator: 'gt', threshold: 16, days: 16, covered: false },
  { operator: 'gte', threshold: 16, days: 16, covered: true },
  { operator: 'gt', threshold: 15, days: 15, covered: false },
  { operator: 'gte', threshold: 14, days: 14, covered: true },
  { operator: 'gt', threshold: 8, days: 8, covered: false },
  { operator: 'gte', threshold: 8, days: 8, covered: true },
] as const

describe('G1 · the six coded SS thresholds are six ss_policy configurations', () => {
  it.each(OPERATORS)(
    'operator $operator at $threshold days with $days attended ⇒ covered=$covered',
    async ({ operator, threshold, days, covered }) => {
      await seedPayrollRuleLayer({
        parameters: { ss_policy: { threshold_operator: operator, day_threshold: threshold } },
      })
      const month = await seedPayrollMonthFixture({
        period: '2026-05',
        attendanceType: 'يوميات',
        payRateKind: 'daily',
        payRate: '20.0000',
        hoursPerDay: 8,
        workedDays: Array.from({ length: days }, (_, index) => index + 1),
      })
      const period = await seedAccountingPeriodFixture({
        departmentId: month.department.id,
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

      const { rows } = await ownerPool().query<{ aggregated_days: number; covered: boolean }>(
        `SELECT aggregated_days, covered FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
        [month.person.id],
      )
      expect(rows[0]?.aggregated_days).toBe(days)
      expect(rows[0]?.covered).toBe(covered)
    },
  )

  it('the statutory default covers a شهري worker below 16 days (by_employment_type)', async () => {
    await seedPayrollRuleLayer() // no ss_policy patch: the template's by_employment_type default
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      hireDate: '2025-06-01', // May 2026 is not the first month of employment
      workedDays: [4, 5, 6], // three days, far below the 16-day daily threshold
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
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

    const { rows } = await ownerPool().query<{ covered: boolean; coverage_basis: string }>(
      `SELECT covered, coverage_basis FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [month.person.id],
    )
    expect(rows[0]?.covered, 'a monthly salary is covered regardless of days (BR-9a)').toBe(true)
    expect(rows[0]?.coverage_basis).toBe('monthly_salaried')
  })
})
