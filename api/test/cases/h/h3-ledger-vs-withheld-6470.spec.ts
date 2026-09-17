import { describe, expect, it } from 'vitest'
import { Money } from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createAdvanceReconciliationService } from '../../../src/money/payroll/index.js'
import { defaultLegalEntityId, seedPersonFixture } from '../../fixtures/p1/index.js'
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
 * Case H3 — `gate.md` §2.2 row `h3-ledger-vs-withheld-6470.spec.ts` (gate.md:67):
 *
 *   > 25,750 vs 19,280 ⇒ 6,470 listed by row, never a bare constant
 *
 * Sources, line by line:
 *   · requirements.md:565 (case H3) — «Ledger 19,280 (517 vouchers) vs withheld 25,750;
 *     −6,470 hand-labeled «سلم لم توزع»».
 *   · spec.md:555-557 (§2.12) — «reconciliation (P-6): Σ vouchers per cycle vs Σ withheld on
 *     slips; the difference is listed with its rows, never a bare constant».
 *   · spec.md:596-597 (the A-6 vocabulary) — the difference resurfaces as فروقات.
 *
 * The arithmetic (inputs sourced: requirements.md:565):
 *   25,750.0000 withheld − 19,280.0000 vouchered = 6,470.0000 unmatched.
 *   The fixture splits it BY ROW: (15,000 withheld − 12,000 vouchered) = 3,000 and
 *   (10,750 withheld − 7,280 vouchered) = 3,470; 3,000 + 3,470 = 6,470.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAdvanceReconciliationService().reconcile` throws
 *   `owedBy('AdvanceReconciliationService', 'P5-T11')`.
 * - **Reaches the writer.** The two disbursed advances (SUBJECT — `seedAdvanceFixture` is
 *   permitted for reconciliation) and the two `advance_repayment` slip lines are inputs; the
 *   unmatched rows and the gap are the service's outcome, never a fixture constant.
 * - **Golden not from the SUT.** 25,750 and 19,280 and 6,470 are requirements.md:565.
 * - **Negative control is reachable.** Withheld exceeds vouchered, so the unmatched rows are
 *   non-empty; a service that returns an empty list is the falsifier.
 * - **Pins sourced.** gate.md:67; requirements.md:565; spec.md:555-557.
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * // CONTRADICTION (PD-190): the P5-T03 L4 delta says `seedPayslipFixture`'s doc now names the
 * // reconciliation family, but fixtures/p5/index.ts:808-821 still reads «settlement / instruction /
 * // transfer / INV-4 / INV-12 / INV-13 / INV-14 specs ONLY». Used here under the delta; reported.
 */

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-h3',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.advance.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('H3 · ledger 19,280 vs withheld 25,750 — the 6,470 gap listed BY ROW', () => {
  it('unmatched_rows carry the gap per row and sum to 6,470.0000', async () => {
    await seedPayrollRuleLayer()
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const secondPerson = await seedPersonFixture({ n: 302, nameAr: 'عامل السلف الثاني' })
    const second = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      personId: secondPerson.id,
      org: first.org,
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: first.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })

    // The vouchered side: 12,000 + 7,280 = 19,280 (requirements.md:565).
    await seedAdvanceFixture({
      personId: first.person.id,
      requestedAmount: '12000.0000',
      approvedAmount: '12000.0000',
      status: 'disbursed',
      voucherNo: 'H3-VOUCHER-1',
      channel: 'bank',
    })
    await seedAdvanceFixture({
      personId: secondPerson.id,
      requestedAmount: '7280.0000',
      approvedAmount: '7280.0000',
      status: 'disbursed',
      voucherNo: 'H3-VOUCHER-2',
      channel: 'bank',
    })

    // The withheld side: 15,000 + 10,750 = 25,750 (requirements.md:565).
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: first.person.id,
      contractId: first.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '15000.0000',
      net: '-14400.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '15000.0000' }],
    })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: secondPerson.id,
      contractId: second.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '500.0000',
      deductions: '10750.0000',
      net: '-10250.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '10750.0000' }],
    })

    // RED HERE: `AdvanceReconciliationService is not implemented yet — P5-T11 owes it`.
    const reconciliation = await createAdvanceReconciliationService().reconcile(
      await readerContext(P5_PERIOD_MAY),
      'H3-CYCLE',
    )

    expect(reconciliation.gap, 'spec.md:557 — the gap is stated, not a bare constant').toBe('6470.0000')
    expect(reconciliation.unmatched_rows.length, 'the gap is listed BY ROW').toBeGreaterThan(0)
    const summed = Money.sum(
      reconciliation.unmatched_rows.map((row) => Money.of(row.gap)),
    )
    expect(
      summed.toString(),
      'Σ row gaps = 3,000.0000 + 3,470.0000 = 6,470.0000 (requirements.md:565)',
    ).toBe('6470.0000')
  })
})
