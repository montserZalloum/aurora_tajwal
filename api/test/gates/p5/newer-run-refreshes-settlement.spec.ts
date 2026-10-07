import { describe, expect, it } from 'vitest'
import { createPaymentFileService, createSettlementService } from '../../../src/money/disbursement/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPaymentInstructionFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * `E2E-R02-014` — QA Run 02 D409/D410: a May payroll re-run (PD-406/PD-577/PD-578, new run
 * versions correcting the 13 negative-net blockers) left P-10's settlement instructions at
 * the EARLIER settlement's amounts. Root cause: `assemble()`'s `if (live) return` (0510's
 * partial-unique-index branch, P5-FIX-02(a)) returned the live settlement UNEXAMINED —
 * never comparing it against the run `periodSlips`/`cycleSlips` already re-read as the
 * CURRENT target.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix, the second `assemble()` call for the SAME
 *   person/period returned `first.settlement` byte-for-byte (net stuck at 600.0000, the
 *   instruction stuck at 600.00) instead of the newer run's 650.0000/650.00.
 * - **Reaches the writer.** Two real `payroll_run` rows (fixture-seeded, lane L5's own
 *   convention — `seedPayrollRunFixture`'s doc header) and two real payslips are the
 *   SUBJECT; the refreshed settlement, the SAME instruction row's amount, and the run
 *   completion hook are the services' OUTCOME.
 * - **Golden not from the SUT.** 500/540/600/650 are plain fixture inputs with no rounding
 *   ambiguity at 2 dp — INV-6's one cut is the only arithmetic in play.
 * - **Pins sourced.** 0510 (`payment_instruction_settlement_unique`, `settlement_net_
 *   payable_is_truncated_net`); PD-356/PD-374/PD-375/PD-419; PD-575 (E2E-R02-011's filed
 *   freeze); QA Run 02 D409/D410 (E2E-R02-014).
 */

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-newer-run-refresh',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-newer-run-refresh',
}

describe('p5 gate · E2E-R02-014 — a newer frozen payment run refreshes a settled settlement in place', () => {
  it('the settlement and its UNFILED instruction follow the newer run’s net — same settlement id, same instruction id', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    const run1 = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'completed' })
    const slip1 = await seedPayslipFixture({
      payrollRunId: run1.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })

    const settlements = createSettlementService()
    await freezePaymentRunForTest(run1.id, CTX)
    const first = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)
    const settled = await settlements.settle(first.settlement.id, CTX)
    expect(settled.settlement.net_payable, 'INV-6’s one cut, first pass').toBe('600.00')
    const instructionId = settled.payment_instruction_id

    // PD-406/PD-577/PD-578: the carry-forward correction re-runs May — a NEW completed
    // payment run, NEW payslip rows, a different net (D409's real E03: 527.40 → 566.11).
    const run2 = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 2, status: 'completed' })
    const slip2 = await seedPayslipFixture({
      payrollRunId: run2.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '650.0000',
      deductions: '0.0000',
      net: '650.0000',
    })
    await freezePaymentRunForTest(run2.id, CTX)

    const refreshed = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)
    expect(refreshed.settlement.id, 'refreshed IN PLACE — never a second settlement row').toBe(first.settlement.id)
    expect(refreshed.settlement.status, 'still settled — a refresh, not a re-settle').toBe('settled')
    expect(refreshed.settlement.net, 'the latest completed run’s net').toBe('650.0000')
    expect(refreshed.settlement.net_payable, 'INV-6’s one cut, re-applied on refresh').toBe('650.00')
    expect(refreshed.settlement.payslip_ids, 'the superseded run’s slip is dropped for the new run’s').toEqual([
      slip2.id,
    ])

    const { rows: instructionAfter } = await ownerPool().query<{ id: string; amount: string }>(
      `SELECT id, amount::text AS amount FROM payment_instruction WHERE settlement_id = $1`,
      [first.settlement.id],
    )
    expect(instructionAfter, '0510’s one-instruction-per-settlement UNIQUE — never a second row').toHaveLength(1)
    expect(instructionAfter[0]?.id, 'the SAME instruction, never a twin').toBe(instructionId)
    expect(instructionAfter[0]?.amount, 'an UNFILED instruction follows its settlement’s new amount').toBe(
      '650.00',
    )

    const { rows: slipStatuses } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM payslip WHERE id = ANY($1::text[])`,
      [[slip1.id, slip2.id]],
    )
    const statusById = new Map(slipStatuses.map((row) => [row.id, row.status]))
    expect(statusById.get(slip1.id), 'the outranked run’s own slip stays settled — history, PD-374/INV-10').toBe(
      'settled',
    )
    expect(statusById.get(slip2.id), 'the new run’s slip is settled too').toBe('settled')

    // Unrelated to the fix, unchanged by it: BOTH runs' slips are now settled, so a
    // THIRD call — nothing new pending — hits the pre-existing "no payable slips" 409
    // (the same 409 a fresh person with no run at all gets). Only a NEWER run's fresh
    // slips ever make `assemble()` return a live row without recomputing anything.
    await expect(
      settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('a FILED instruction is not silently edited — the file goes stale and `transmit()` refuses (PD-575)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })

    // `seedSettlementFixture`/`seedPaymentInstructionFixture` (permitted for file specs,
    // `payment-file-excludes-held.spec.ts`'s own convention) build the FIRST settled
    // settlement + its filed bank instruction directly — a placeholder payslip id is
    // fine here: `assemble()` never reads it back, only compares it against the fresh
    // run's real slip ids to decide whether a refresh is due.
    const { id: settlementId } = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['GATE-STALE-FILE-SLIP'],
      gross: '500.0000',
      deductions: '0.0000',
      net: '500.0000',
      settled: true,
    })
    await seedPaymentInstructionFixture({
      settlementId,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'GATE-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })

    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    expect(file.instruction_count).toBe(1)
    expect(file.total).toBe('500.00')

    // A newer completed payment run — the real event this fix reacts to.
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '540.0000',
      deductions: '0.0000',
      net: '540.0000',
    })
    await freezePaymentRunForTest(run.id, CTX)
    await createSettlementService().assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)

    const { rows: mismatch } = await ownerPool().query<{ net_payable: string; amount: string }>(
      `SELECT s.net_payable::text AS net_payable, pi.amount::text AS amount
         FROM settlement s JOIN payment_instruction pi ON pi.settlement_id = s.id
        WHERE s.id = $1`,
      [settlementId],
    )
    expect(mismatch[0]?.net_payable, 'the settlement refreshed to the newer run').toBe('540.00')
    expect(mismatch[0]?.amount, 'the FILED instruction stays frozen at its old amount').toBe('500.00')

    await expect(files.transmit(file.id, CTX)).rejects.toMatchObject({
      status: 409,
      messageAr: expect.stringContaining('لا يطابق آخر احتساب'),
    })
  })

  it('money already SENT is final — a settlement whose file was TRANSMITTED keeps the paid figure', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })

    // `seedSettlementFixture`/`seedPaymentInstructionFixture` (permitted for file specs,
    // `payment-file-excludes-held.spec.ts`'s own convention) build the FIRST settled
    // settlement + its filed bank instruction directly — a placeholder payslip id is
    // fine here: `assemble()` never reads it back, only compares it against the fresh
    // run's real slip ids to decide whether a refresh is due.
    const { id: settlementId } = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['GATE-SENT-FILE-SLIP'],
      gross: '500.0000',
      deductions: '0.0000',
      net: '500.0000',
      settled: true,
    })
    await seedPaymentInstructionFixture({
      settlementId,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'GATE-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })

    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    expect(file.instruction_count).toBe(1)
    expect(file.total).toBe('500.00')

    await files.transmit(file.id, CTX)

    // A newer completed payment run — the real event this fix reacts to.
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '540.0000',
      deductions: '0.0000',
      net: '540.0000',
    })
    await freezePaymentRunForTest(run.id, CTX)
    await createSettlementService().assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)

    const { rows: mismatch } = await ownerPool().query<{ net_payable: string; amount: string }>(
      `SELECT s.net_payable::text AS net_payable, pi.amount::text AS amount
         FROM settlement s JOIN payment_instruction pi ON pi.settlement_id = s.id
        WHERE s.id = $1`,
      [settlementId],
    )
    expect(mismatch[0]?.net_payable, 'the transmitted settlement keeps the amount the bank received').toBe('500.00')
    expect(mismatch[0]?.amount).toBe('500.00')
  })

  it('WIRING — a run reaching `completed` fires the SAME refresh through `runFinishedHooks` (no `assemble()` call at all)', async () => {
    let app: TestApp | undefined
    try {
      // The registered subscriber (`surfaces/workflow/subscriptions/disbursement-refresh.ts`)
      // only exists once `WorkflowModule.onModuleInit()` has run.
      app = await createTestApp()

      await seedPayrollRuleLayer()
      const org = await seedOrgFixture()
      const month = await seedPayrollMonthFixture({
        period: P5_PERIOD_MAY,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '300.0000',
        classify: false,
        workedDays: [],
      })
      const period = await seedAccountingPeriodFixture({
        departmentId: org.openDepartmentId,
        yearMonth: P5_PERIOD_MAY,
        status: 'open',
      })
      const run1 = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'completed' })
      await seedPayslipFixture({
        payrollRunId: run1.id,
        personId: month.person.id,
        contractId: month.contract.id,
        periodRef: P5_PERIOD_MAY,
        gross: '300.0000',
        deductions: '0.0000',
        net: '300.0000',
      })
      await freezePaymentRunForTest(run1.id, CTX)
      const settlements = createSettlementService()
      const first = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)
      await settlements.settle(first.settlement.id, CTX)

      const run2 = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 2 })
      await seedPayslipFixture({
        payrollRunId: run2.id,
        personId: month.person.id,
        contractId: month.contract.id,
        periodRef: P5_PERIOD_MAY,
        gross: '333.0000',
        deductions: '0.0000',
        net: '333.0000',
      })

      // Completion alone cannot feed settlement. The freeze transition re-fires the
      // workflow finish hook after this payment version enters the selector.
      await createPayrollRunService().freeze(run2.id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)

      const { rows } = await ownerPool().query<{ net_payable: string }>(
        `SELECT net_payable::text AS net_payable FROM settlement WHERE id = $1`,
        [first.settlement.id],
      )
      expect(rows[0]?.net_payable, 'the hook refreshed the settlement with no assemble() call at all').toBe(
        '333.00',
      )
    } finally {
      await app?.close()
    }
  })
})
