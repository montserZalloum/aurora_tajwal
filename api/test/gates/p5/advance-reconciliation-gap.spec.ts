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
 * `gates/p5/advance-reconciliation-gap.spec.ts` — `gate.md:103` (§2.3):
 *
 *   > `advance-balance-excludes-future.spec.ts` · `advance-recovery-state-machine.spec.ts`
 *   > · **`advance-reconciliation-gap.spec.ts`** | H6, H2, **H3**
 *
 * H3 is gated at `gate.md:67` («25,750 vs 19,280 ⇒ 6,470 listed by row, never a bare
 * constant»). Sources:
 *   · requirements.md:565 (case H3) — ledger 19,280 vs withheld 25,750; −6,470 «سلم لم توزع».
 *   · spec.md:555-557 (§2.12) — «the difference is listed with its rows, never a bare
 *     constant».
 *
 * The arithmetic (inputs sourced: requirements.md:565): 25,750.0000 − 19,280.0000 =
 * 6,470.0000, split by row as (15,000 − 12,000) = 3,000 and (10,750 − 7,280) = 3,470.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAdvanceReconciliationService().reconcile` throws
 *   `owedBy('AdvanceReconciliationService', 'P5-T11')`.
 * - **Reaches the writer.** The advances and the withheld slip lines are inputs; the unmatched
 *   rows and the gap are the service's outcome.
 * - **Golden not from the SUT.** 25,750 / 19,280 / 6,470 are requirements.md:565.
 * - **Negative control is reachable.** Withheld exceeds vouchered, so a non-empty row list is
 *   the reachable state; an empty list is the falsifier.
 * - **Pins sourced.** gate.md:67,103; requirements.md:565; spec.md:555-557.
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
      userAccountId: 'p5-gate-adv-recon',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.advance.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('gate p5 · advance-reconciliation-gap: the 6,470 gap listed BY ROW', () => {
  it('unmatched_rows sum to 6,470.0000, never stated as a bare constant', async () => {
    await seedPayrollRuleLayer()
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const secondPerson = await seedPersonFixture({ n: 8302, nameAr: 'عامل السلف الثاني' })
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

    await seedAdvanceFixture({
      personId: first.person.id,
      requestedAmount: '12000.0000',
      approvedAmount: '12000.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H3-VOUCHER-1',
      channel: 'bank',
    })
    await seedAdvanceFixture({
      personId: secondPerson.id,
      requestedAmount: '7280.0000',
      approvedAmount: '7280.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H3-VOUCHER-2',
      channel: 'bank',
    })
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
      'GATE-H3-CYCLE',
    )
    expect(reconciliation.unmatched_rows.length).toBeGreaterThan(0)
    expect(
      Money.sum(reconciliation.unmatched_rows.map((row) => Money.of(row.gap))).toString(),
      '3,000.0000 + 3,470.0000 = 6,470.0000 (requirements.md:565)',
    ).toBe('6470.0000')
  })
})
