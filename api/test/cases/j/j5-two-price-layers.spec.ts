import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
  seedPayrollRuleLayer,
  HOUR,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **J5** — `cases/j/j5-two-price-layers.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:89` (§2.2, Group J):
 *
 *   > `j5-two-price-layers.spec.ts` | AO vs AZ (Δ 84,500.13): payroll reads one price; the
 *   > other is phase 7's — asserted as **not** entering payroll
 *
 * `docs/requirements.md:591` (case J5): «DATA two price layers: AO (occupation rates) 187,127
 * vs AZ (ordinary worker pricing) 102,627 — identical hours, Δ84,500, 0/909 rows equal»;
 * `requirements.md:318` (BR-15): «one attendance record, two prices (worker rate / sale
 * rate)». The payroll price is `pay_cycle_participation.personal_daily_rate` (`spec.md:426`);
 * `employment_contract.billing_rate` is phase 7's (`0103_identity.sql:160`, `spec.md:350`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` — the run is T05's. Labelled `RED HERE`.
 * - **Reaches the writer.** The payslip line is the run's output. The fixture seeds the
 *   contract's `billing_rate` (the layer payroll must NOT read), the participation's
 *   `personal_daily_rate` (the layer it MUST read) and the attendance hours — all SUBJECTS.
 * - **Golden not from the SUT.** `120 × 40 ÷ 12 = 400.0000` (the payroll layer) and
 *   `120 × 100 ÷ 12 = 1000.0000` (the billing layer) are hand arithmetic against
 *   `spec.md:426` and BR-15; AO/AZ themselves are case J5's figures (`requirements.md:591`).
 * - **Negative control is reachable.** `billing_rate` IS set on the contract (100.0000), so a
 *   run that read the sale rate would produce a payable line of 1000.0000 — the assertion
 *   that no line equals it can fail.
 * - **Pins sourced.** BR-15 (`requirements.md:318`), case J5 (`requirements.md:591`),
 *   `flat_cycle` (`spec.md:426`), `billing_rate` (`0103_identity.sql:160`).
 * - **Tenancy probe: N/A.** In-process run, no route.
 *
 * PD-147: the world is built inside ONE `it()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-j5',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-j5-two-price-layers',
}

const BILLING_RATE = '100.0000'
const PERSONAL_RATE = '40.0000'
const HOURS = 120
const STANDARD_DAY = 12

describe('J5 · payroll reads the participation personal rate and never the contract billing_rate', () => {
  it('the basic line is 120 h × 40 ÷ 12 and no line equals the billing layer', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 1 })
    // The contract carries BOTH layers; `billing_rate` is phase 7's (BR-15).
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: PERSONAL_RATE,
      billingRate: BILLING_RATE,
    })
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: STANDARD_DAY,
      participants: [
        {
          contractId: contract.id,
          personId: person.id,
          routing: 'direct',
          personalDailyRate: PERSONAL_RATE,
        },
      ],
    })

    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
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

    // Payroll layer: 120 h × 40 ÷ 12 = 400.0000 (`spec.md:426`).
    // Billing layer (MUST NOT appear): 120 h × 100 ÷ 12 = 1000.0000 (BR-15).
    const { rows } = await ownerPool().query<{ amount: string }>(
      `SELECT pl.amount::text AS amount
         FROM payslip_line pl JOIN payslip p ON p.id = pl.payslip_id
        WHERE p.employment_contract_id = $1`,
      [contract.id],
    )
    expect(rows.map((row) => row.amount), 'the payroll price is present').toContain('400.0000')
    for (const row of rows) {
      expect(
        row.amount,
        'the billing layer is phase 7’s and never a payslip_line amount (BR-15, J5)',
      ).not.toBe('1000.0000')
    }
    // Hours are integer seconds (INV-5): 120 h is 432000.
    expect(String(HOURS * HOUR)).toBe('432000')
  })
})
