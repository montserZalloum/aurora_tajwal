import { describe, expect, it } from 'vitest'
import { Money } from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createAdvanceService } from '../../../src/money/payroll/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'

/**
 * `gates/p5/advance-balance-excludes-future.spec.ts` — `gate.md:103` (§2.3):
 *
 *   > `advance-balance-excludes-future.spec.ts` · `advance-recovery-state-machine.spec.ts`
 *   > · `advance-reconciliation-gap.spec.ts` | **H6**, H2, H3
 *
 * H6 is gated at `gate.md:70` («Tadamon 2,650 mirage ⇒ balance = total − posted; Phosphate
 * `=1000/3` matches»). Sources:
 *   · requirements.md:568 (case H6) — future installments wrongly subtracted (2,650 mirage).
 *   · spec.md:554 (§2.12) — «balance := approved − Σ POSTED installments — never
 *     future-scheduled».
 *   · `advance_installment.posted_payslip_line_id` (0507:102-104,436-439) — «posted» means on a
 *     payslip line; the fixture exposes `installments[].postedPayslipLineId`.
 *
 * The arithmetic (inputs sourced: requirements.md:568, spec.md:554): approved 3,000.0000; three
 * scheduled 1,000.0000 installments; ONE is POSTED (pointed at a real `advance_repayment` line),
 * so the balance is 2,000.0000 — never 0 (subtracting the two future ones) and never 3,000.0000.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAdvanceService().installments` throws
 *   `owedBy('AdvanceService', 'P5-T11')`.
 * - **Reaches the writer.** The advance, its installments and the withholding line are the
 *   SUBJECT; the rows and the balance rule are the service's outcome.
 * - **Golden not from the SUT.** `=1000/3` and the mirage are requirements.md:568.
 * - **Negative control is reachable.** Two future installments are unposted, so a service
 *   subtracting scheduled amounts yields 0 — the forbidden path.
 * - **Pins sourced.** gate.md:70,103; requirements.md:568; spec.md:554; 0507:102-104,436-439.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-gate-adv-balance',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.advance.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p5 · advance-balance-excludes-future: approved − Σ POSTED, never the mirage', () => {
  it('one of three installments posted ⇒ balance 2,000.0000; the two future ones do not reduce it', async () => {
    await seedPayrollRuleLayer()
    const subject = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1000.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: subject.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const withholding = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: subject.person.id,
      contractId: subject.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '1000.0000',
      deductions: '1000.0000',
      net: '0.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '1000.0000' }],
    })
    const postedLineId = withholding.lineIds[0]
    if (postedLineId === undefined) throw new Error('gate H6: the payslip produced no advance_repayment line')

    const { id } = await seedAdvanceFixture({
      personId: subject.person.id,
      requestedAmount: '3000.0000',
      approvedAmount: '3000.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H6-VOUCHER',
      channel: 'bank',
      installments: [
        { sequence: 1, duePeriod: P5_PERIOD_MAY, amount: '1000.0000', postedPayslipLineId: postedLineId },
        { sequence: 2, duePeriod: '2026-06', amount: '1000.0000' },
        { sequence: 3, duePeriod: '2026-07', amount: '1000.0000' },
      ],
    })

    // RED HERE: `AdvanceService is not implemented yet — P5-T11 owes it`.
    const installments = await createAdvanceService().installments(await readerContext(P5_PERIOD_MAY), id, {
      page: 1,
      limit: 50,
    })
    expect(installments.rows).toHaveLength(3)

    const posted = Money.sum(
      installments.rows
        .filter((row) => row.posted_payslip_line_id !== null)
        .map((row) => Money.of(row.amount)),
    )
    expect(
      Money.of('3000.0000').sub(posted).toString(),
      'spec.md:554 / requirements.md:568 — ONE posted ⇒ 2,000.0000, not the mirage',
    ).toBe('2000.0000')
  })
})
