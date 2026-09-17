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
 * Case **G6** — `cases/g/g6-one-subscription-per-person.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:59` (§2.2, Group G):
 *
 *   > `g6-one-subscription-per-person.spec.ts` | duplicate contract rows ⇒ one deduction
 *
 * `docs/requirements.md:555` (case G6): «Insurance charged once per person across duplicate
 * contract rows (both Cementra months, zero counter-examples corpus-wide) | **closed س15**:
 * one subscription per person». `requirements.md:305` (BR-9c) and `spec.md:529` give the
 * mechanism: «exactly ONE subscription per person regardless of contract count»; the
 * `person_month_deduction` UNIQUE `(person_id, year_month, line_type)` is PRD-INV-20
 * (`spec.md:121-131`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` (the run's person-level pass).
 * - **Reaches the writer.** The two contracts and their records are the SUBJECT; the single
 *   `ss_employee` line and the single `person_month_deduction` row are the run's outcomes.
 * - **Golden not from the SUT.** 75.00 = 1,000.00 × 7.5 % (BR-9, common.ts:133); «one
 *   subscription» is requirements.md:305,555.
 * - **Negative control is reachable.** BOTH departments run, so a double deduction is the
 *   reachable forbidden path; the second run must read the first's row, not post a second.
 * - **Pins sourced.** gate.md:59; requirements.md:305,555; spec.md:79-96,121-131.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g6',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g6-one-subscription',
}

describe('G6 · one social-security subscription per person across duplicate contracts (BR-9c)', () => {
  it('a person on two contracts in two departments is deducted once: 75.00, not 150.00', async () => {
    await seedPayrollRuleLayer()
    // Two contracts for ONE person, each a full month at a 1,000.00 registered pot.
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1000.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '1000.0000',
      primary: true,
    })
    // A second post for the same person needs a distinct org: the exclusion constraint keys
    // on (person, site, department, title), so repeating the default org is a 23P01.
    const secondOrg = await seedOrgFixture({ n: 2 })
    const second = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1000.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '1000.0000',
      personId: first.person.id,
      org: secondOrg,
      departmentId: secondOrg.openDepartmentId,
    })

    for (const departmentId of [first.department.id, second.department.id]) {
      const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: P5_PERIOD_MAY })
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
    }

    const { rows: lines } = await ownerPool().query<{ n: string; total: string }>(
      `SELECT count(*)::text AS n, COALESCE(sum(l.amount), 0)::text AS total
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.person_id = $1 AND l.line_type = 'ss_employee'`,
      [first.person.id],
    )
    expect(lines[0]?.n, 'ONE ss_employee line for the person, whatever the contract count').toBe('1')
    expect(lines[0]?.total, '1,000.00 × 7.5 % = 75.00 — never 150.00').toBe('75.0000')

    const { rows: ledger } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM person_month_deduction
        WHERE person_id = $1 AND year_month = $2 AND line_type = 'ss_employee'`,
      [first.person.id, P5_PERIOD_MAY],
    )
    expect(ledger[0]?.n, 'the INV-20 ledger holds exactly one row per (person, month, type)').toBe('1')

    const { rows: assessments } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
      [first.person.id, P5_PERIOD_MAY],
    )
    expect(assessments[0]?.n).toBe('1')
  })
})
