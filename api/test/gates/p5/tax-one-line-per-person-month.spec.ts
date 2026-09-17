import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/tax-one-line-per-person-month.spec.ts` — `gate.md:102` (§2.3):
 *
 *   > `tax-brackets-empty-halts.spec.ts` · **`tax-one-line-per-person-month.spec.ts`** · …
 *   > | halt into queue; **`INV-20`**; a hand-computed EOS figure stated in the test
 *
 * `docs/PRD.md:1772` (§5.5.6): «post `ss_employee` to target ONLY  # PRD-INV-20»; `spec.md:126-131`
 * extends the uniqueness to tax: «this IS PRD-INV-20: "One social-security deduction per person
 * per month, and one income-tax line …"». The ledger row is
 * `person_month_deduction(person_id, year_month, line_type)` with a UNIQUE key, and
 * `income_tax` is one of its four types (`spec.md:121-124`). `spec.md:543` (§2.10) says the same
 * for tax: «posts one `income_tax` line to the primary slip through `person_month_deduction`
 * (`INV-20`)».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` (the run's person-level pass).
 * - **Reaches the writer.** The two contracts and the bracket table are the SUBJECT; the
 *   single `income_tax` line and the single ledger row are the run's outputs.
 * - **Golden not from the SUT.** «one line per person per month» is PRD.md:1772 /
 *   spec.md:126-131; the bracket values are the seeded `income_tax_bracket` rows.
 * - **Negative control is reachable.** BOTH departments run, so a second posting is the
 *   reachable forbidden path; the UNIQUE key (or the reserved-then-read rule) must absorb it.
 * - **Pins sourced.** gate.md:102; PRD.md:1772; spec.md:121-131,543.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-tax-inv20',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-tax-inv20',
}

describe('gate p5 · tax-one-line-per-person-month: INV-20 holds for income_tax across departments', () => {
  it('two runs in two departments for one person post ONE income_tax line', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1500.0000',
      hoursPerDay: 8,
      primary: true,
    })
    // A second post needs a distinct org (the exclusion constraint keys on the post).
    const secondOrg = await seedOrgFixture({ n: 2 })
    const second = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1200.0000',
      hoursPerDay: 8,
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

    const { rows: taxLines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.person_id = $1 AND l.line_type = 'income_tax'`,
      [first.person.id],
    )
    expect(taxLines[0]?.n, 'ONE income-tax line per person per month').toBe('1')

    const { rows: ledger } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM person_month_deduction
        WHERE person_id = $1 AND year_month = $2 AND line_type = 'income_tax'`,
      [first.person.id, P5_PERIOD_MAY],
    )
    expect(ledger[0]?.n, 'the UNIQUE key is the mechanism').toBe('1')
  })
})
