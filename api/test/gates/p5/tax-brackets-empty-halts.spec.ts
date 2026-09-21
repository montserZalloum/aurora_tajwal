import { describe, expect, it } from 'vitest'
import type { IncomeTaxCalculator } from '../../../src/money/payroll/index.js'
import {
  TaxBracketsMissing,
  createIncomeTaxCalculator,
  createPayrollComputeJobHandler,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/tax-brackets-empty-halts.spec.ts` — `gate.md:102` (§2.3):
 *
 *   > `tax-brackets-empty-halts.spec.ts` · `tax-one-line-per-person-month.spec.ts` ·
 *   > `eos-from-hire-date.spec.ts` · `eos-enrolled-share-parameter.spec.ts` | **halt into
 *   > queue**; `INV-20`; a hand-computed EOS figure stated in the test
 *
 * `docs/PRD.md:1788` (§5.5.6): «**The brackets are not in the corpus** — they must be supplied
 * by the customer's accountant at configuration». `spec.md:260-263` is the contract:
 * «an **EMPTY set for the period → the run halts the tax line into
 * `review_queue(tax_brackets_missing)`**, the slip stays `halted`, and the run reports it;
 * **nothing is paid untaxed by default**». The halt reason vocabulary is
 * `PAYSLIP_HALT_REASONS` (`payroll.enums.ts:75-84`, `tax_brackets_empty`) and the queue kind
 * `tax_brackets_missing` is registered by phase 5 (`spec.md:644`). DD-5
 * (`DECISIONS.md:15`) is the decision.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createIncomeTaxCalculator()` throws
 *   `owedBy('IncomeTaxCalculator', 'P5-T12')`; the run path throws
 *   `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The empty bracket table and the person are the SUBJECT; the halt
 *   and the queue item are the run's outputs.
 * - **Golden not from the SUT.** «empty ⇒ halt into `tax_brackets_missing`» is spec.md:260-263;
 *   the reason strings are the enums' own.
 * - **Negative control is reachable.** `seedTaxBracketsFixture({ empty: true })` asserts the
 *   table is GENUINELY empty for the entity, so the halt is not an artefact of a later seed.
 * - **Pins sourced.** gate.md:102; PRD.md:1788; spec.md:260-263,644; DD-5; enums.ts:75-84.
 * - **Tenancy probe: N/A.** In-process calculator/run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-tax-empty',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-tax-empty',
}

describe('gate p5 · tax-brackets-empty-halts: an empty bracket set halts the tax line, never pays it untaxed', () => {
  it('the calculator refuses an empty bracket set with TaxBracketsMissing', async () => {
    await seedTaxBracketsFixture({ empty: true })
    const calculator: IncomeTaxCalculator = createIncomeTaxCalculator()

    // RED HERE: `IncomeTaxCalculator is not implemented yet — P5-T12 owes it`.
    await expect(
      calculator.compute({ personId: 'P5-TAX-PERSON', periodRef: P5_PERIOD_MAY, taxableBase: '600.0000' }, CTX),
    ).rejects.toBeInstanceOf(TaxBracketsMissing)
  })

  it('the run halts the slip `tax_brackets_empty` and raises queue item `tax_brackets_missing`', async () => {
    await seedPayrollRuleLayer({ taxBrackets: false })
    await seedTaxBracketsFixture({ empty: true })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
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

    const legalEntityId = await defaultLegalEntityId()
    const readContext: ScopeContext = {
      principal: {
        userAccountId: CTX.actorId,
        realm: 'staff',
        roles: ['payroll_accountant'],
        permissions: ['payroll.run.read'],
        legalEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
      asOf: P5_PERIOD_MAY,
    }
    const run = await createPayrollRunService().get(readContext, started.run_id)
    expect(run.halts[0]?.person_name_ar, 'the halt names the affected person').toBe(month.person.nameAr)
    expect(run.halts[0]?.master_job_number, 'the halt carries the human job reference').toBe(
      month.person.masterJobNumber,
    )

    const { rows: slips } = await ownerPool().query<{ halt_reason: string | null }>(
      `SELECT halt_reason FROM payslip WHERE person_id = $1 AND period_ref = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(slips[0]?.halt_reason, 'the slip stays halted').toBe('tax_brackets_empty')

    const { rows: queue } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item WHERE kind = 'tax_brackets_missing'`,
    )
    expect(queue[0]?.n, 'the halt is visible in the queue, not silent').toBe('1')

    const { rows: taxLines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.person_id = $1 AND l.line_type = 'income_tax'`,
      [month.person.id],
    )
    expect(taxLines[0]?.n, 'nothing is paid untaxed by default').toBe('0')
  })
})
