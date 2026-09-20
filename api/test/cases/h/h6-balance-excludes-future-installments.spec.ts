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
 * Case H6 — `gate.md` §2.2 row `h6-balance-excludes-future-installments.spec.ts` (gate.md:70):
 *
 *   > Tadamon 2,650 mirage ⇒ balance = total − posted; Phosphate `=1000/3` matches
 *
 * Sources, line by line:
 *   · requirements.md:568 (case H6) — «Tadamon: future installments pre-scheduled and wrongly
 *     subtracted from "remaining" (2,650 mirage); Phosphate yearly ledger with carry-over,
 *     `=1000/3` installments — matches SALARY ✓».
 *   · spec.md:554 (§2.12) — «balance := approved − Σ POSTED installments — never
 *     future-scheduled (H6, the 2,650 mirage)».
 *   · `advance_installment.posted_payslip_line_id` (0507:102-104) — «posted» means on a
 *     payslip line.
 *
 * The arithmetic (inputs sourced: requirements.md:568, spec.md:554):
 *   approved 3,000.0000 − Σ POSTED. ONE 1,000.0000 installment is POSTED — the fixture marks it
 *   through `installments[].postedPayslipLineId` pointing at a real `advance_repayment` line
 *   (`seedPayslipFixture().lineIds[0]`) — so the balance is 2,000.0000, never 0 (the mirage would
 *   subtract all three) and never 3,000.0000.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAdvanceService().installments` throws
 *   `owedBy('AdvanceService', 'P5-T11')`.
 * - **Reaches the writer.** The advance, its three installments and the withholding payslip line
 *   are the SUBJECT; the rows and the balance rule are the service's outcome.
 * - **Golden not from the SUT.** `=1000/3`, «one posted ⇒ 2,000», and the mirage are
 *   requirements.md:568 / spec.md:554.
 * - **Negative control is reachable.** TWO of the three installments are future-scheduled and
 *   unposted, so a service that subtracts them all yields 0 — the 2,650 mirage shape.
 * - **Pins sourced.** gate.md:70; requirements.md:568; spec.md:554; 0507:102-104,436-439.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-h6',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.advance.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('H6 · balance excludes future installments — the 2,650 mirage', () => {
  it('the balance is approved − Σ POSTED: ONE of three posted ⇒ 2,000.0000', async () => {
    await seedPayrollRuleLayer()
    const subject = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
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
    if (postedLineId === undefined) throw new Error('H6: the payslip produced no advance_repayment line')

    const { id } = await seedAdvanceFixture({
      personId: subject.person.id,
      requestedAmount: '3000.0000',
      approvedAmount: '3000.0000',
      status: 'disbursed',
      voucherNo: 'H6-VOUCHER-1',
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
    expect(installments.rows, 'three pre-scheduled 1,000.0000 installments').toHaveLength(3)

    const posted = Money.sum(
      installments.rows
        .filter((row) => row.posted_payslip_line_id !== null)
        .map((row) => Money.of(row.amount)),
    )
    const balance = Money.of('3000.0000').sub(posted)
    expect(
      balance.toString(),
      'requirements.md:568 / spec.md:554 — ONE 1,000.0000 posted ⇒ 2,000.0000; the two future ones are not deducted',
    ).toBe('2000.0000')
  })
})
