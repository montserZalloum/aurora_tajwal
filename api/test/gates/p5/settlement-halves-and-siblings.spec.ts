import { describe, expect, it } from 'vitest'
import { Money, truncate } from '@tajwal/contracts'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { capturePaymentRunApprovalBasisForTest, freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'

/**
 * `gates/p5/settlement-halves-and-siblings.spec.ts` — `gate.md:104` (§2.3):
 *
 *   > `settlement-halves-and-siblings.spec.ts` · `payment-file-excludes-held.spec.ts` ·
 *   > `payment-file-recall.spec.ts` · `channel-schemas.spec.ts` | one settlement, one
 *   > instruction; file query blind to held; recall → suspense + فروقات; per-channel required
 *   fields
 *
 * Sources, line by line:
 *   · spec.md:281-297 (§1.7) — a settlement aggregates a person's slips across CONTRACTS and
 *     across a free-date cycle's monthly halves into ONE entity; `net_payable` is TRUNC applied
 *     ONCE, here and nowhere else.
 *   · spec.md:575-581 (§2.14) — a cycle 13 Apr–17 May produces an April half and a May half as
 *     two payslips; the settlement assembles both halves (and any concurrent-contract siblings).
 *   · spec.md:17 (INV-6) / spec.md:286 — `settlement.net_payable = truncate(net, 2)`, ONCE.
 *
 * The arithmetic IS the pin (INV-6, BR-13): one half-cent-bearing slip pair is enough to tell the
 * two sites apart, and no corpus figure is needed because the property is the invariant itself.
 *   half A 10.0050 + half B 10.0050 + sibling 5.0000 = 25.0100;
 *   trunc(25.0100, 2) = 25.01  ≠  trunc(10.0050,2) + trunc(10.0050,2) + trunc(5.0000,2)
 *                              = 10.00 + 10.00 + 5.00 = 25.00.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createSettlementService().assemble` throws
 *   `owedBy('SettlementService', 'P5-T13')`.
 * - **Reaches the writer.** The cycle, the participant and the sibling contract are the
 *   SUBJECT; the three seeded payslips are the subject slips; the ONE settlement and its
 *   `net_payable` are T13's outcome (`seedSettlementFixture` is deliberately NOT used — this is
 *   the assembly spec the fixture forbids itself for).
 * - **Golden not from the SUT.** «TRUNC once» is spec.md:17/286; the halves are spec.md:575-581.
 * - **Negative control is reachable.** Three slips, so «Σ per-slip truncation» (25.00) and
 *   «truncation once» (25.01) differ — the forbidden path is reachable.
 * - **Pins sourced.** gate.md:104; spec.md:17,281-297,575-581; PD-147 (one `it()` per heavy
 *   fixture — the cycle is seeded once).
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-settlement-halves',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-settlement-halves',
}

const HALF_A_NET = '10.0050'
const HALF_B_NET = '10.0050'
const SIBLING_NET = '5.0000'

describe('gate p5 · settlement-halves-and-siblings: ONE settlement, TRUNC once', () => {
  it('the two halves and the sibling assemble into ONE settlement whose net_payable is truncated once', async () => {
    await seedPayrollRuleLayer()
    const participant = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const sibling = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '400.0000',
      personId: participant.person.id,
      org: await seedOrgFixture({ n: 2 }),
      classify: false,
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      participants: [
        {
          contractId: participant.contract.id,
          personId: participant.person.id,
          routing: 'direct',
          personalDailyRate: '20.0000',
        },
      ],
    })
    const aprilPeriod = await seedAccountingPeriodFixture({
      departmentId: participant.department.id,
      yearMonth: '2026-04',
    })
    const mayPeriod = await seedAccountingPeriodFixture({
      departmentId: participant.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const aprilRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: aprilPeriod.id,
      payCycleId: cycle.id,
      status: 'completed',
    })
    const mayRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: mayPeriod.id,
      payCycleId: cycle.id,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: aprilRun.id,
      personId: participant.person.id,
      contractId: participant.contract.id,
      periodRef: '2026-04',
      gross: HALF_A_NET,
      deductions: '0.0000',
      net: HALF_A_NET,
      isPrimary: true,
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 10 * HOUR, exactAmount: HALF_A_NET }],
    })
    await seedPayslipFixture({
      payrollRunId: mayRun.id,
      personId: participant.person.id,
      contractId: participant.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: HALF_B_NET,
      deductions: '0.0000',
      net: HALF_B_NET,
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 10 * HOUR, exactAmount: HALF_B_NET }],
    })
    await seedPayslipFixture({
      payrollRunId: mayRun.id,
      personId: sibling.person.id,
      contractId: sibling.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: SIBLING_NET,
      deductions: '0.0000',
      net: SIBLING_NET,
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 5 * HOUR, exactAmount: SIBLING_NET }],
    })
    await capturePaymentRunApprovalBasisForTest(aprilRun.id)
    await capturePaymentRunApprovalBasisForTest(mayRun.id)
    await freezePaymentRunForTest(aprilRun.id, CTX)
    await freezePaymentRunForTest(mayRun.id, CTX)

    // RED HERE: `SettlementService is not implemented yet — P5-T13 owes it`.
    const assembled = await createSettlementService().assemble(
      { pay_cycle_id: cycle.id, person_id: participant.person.id },
      CTX,
    )

    expect(
      assembled.settlement.payslip_ids,
      'two halves + one sibling contract ⇒ ONE settlement (spec.md:288-297,575-581)',
    ).toHaveLength(3)
    // An ASSEMBLED settlement carries no net_payable (0510 `settlement_assembled_has_no_payable`):
    // the ONE truncation is settle()'s (INV-6's second site, spec §1.7).
    expect(assembled.settlement.net_payable).toBeNull()
    expect(assembled.settlement.net, 'Σ nets at 4 dp, untruncated').toBe('25.0100')
    expect(assembled.settlement.person_name_ar).toBe(participant.person.nameAr)
    expect(assembled.settlement.master_job_number).toBe(participant.person.masterJobNumber)
    const settled = await createSettlementService().settle(assembled.settlement.id, CTX)
    expect(
      settled.settlement.net_payable,
      'TRUNC is applied ONCE (spec.md:286): 25.01, never Σ trunc(net_i, 2) = 25.00',
    ).toBe(truncate(Money.of('25.0100'), 2).toString())
    expect(
      Money.sum([
        truncate(Money.of(HALF_A_NET), 2),
        truncate(Money.of(HALF_B_NET), 2),
        truncate(Money.of(SIBLING_NET), 2),
      ]).toString(),
      'the forbidden two-site path — 25.00',
    ).not.toBe(assembled.settlement.net_payable)
    expect(settled.settlement.settled_by_display_name).toBe(CTX.actorId)
  })
})
