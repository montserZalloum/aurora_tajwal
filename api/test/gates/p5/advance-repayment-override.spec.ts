import { describe, expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { inTransaction } from '../../../src/platform/db/tx.js'

const CTX = {
  actorId: 'p5-advance-override-proposer',
  actorRole: 'system',
  realm: 'staff' as const,
  requestId: 'p5-advance-repayment-override',
}
const APPROVER_ID = 'p5-advance-override-approver'

describe('advance repayment overrides stay whole-or-zero and can always be voided', () => {
  it('refuses partial and zero values at proposal and apply', async () => {
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: '2026-05',
      gross: '600.0000',
      deductions: '100.0000',
      net: '500.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '100.0000' }],
    })
    const ctx = { ...CTX, legalEntityId: month.org.legalEntityId } as WriteContext
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'ADVANCE-WHOLE-ONLY' })
    const overrides = createPayrollOverrideService()

    for (const appliedValue of ['50.0000', '0.0000']) {
      await expect(overrides.propose(
        { subject: { payslip_line: slip.lineIds[0]! }, applied_value: appliedValue, reason_code_id: reasonCodeId, note: null },
        ctx,
      )).rejects.toThrow(/advance instalments must be recovered in full or carried forward/)
    }

    // Construct the already-approved legacy shape through the state-machine kernel to
    // prove apply independently guards records that predate the proposal refusal.
    const kernel = createOverrideService()
    const approved = await kernel.propose({
      subjectRef: { payslip_line: slip.lineIds[0]! },
      computedValue: '100.0000',
      appliedValue: '50.0000',
      moneyEffect: '-50.0000',
      reasonCodeId,
      proposedBy: CTX.actorId,
      legalEntityId: month.org.legalEntityId,
    })
    await kernel.approve(approved.id, APPROVER_ID, 'legacy partial override', month.org.legalEntityId)
    await expect(overrides.apply(approved.id, ctx)).rejects.toThrow(
      /advance instalments must be recovered in full or carried forward/,
    )
  })

  it('voids an already-applied legacy partial override and restores the computed line', async () => {
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: '2026-05',
      gross: '600.0000',
      deductions: '100.0000',
      net: '500.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '100.0000' }],
    })
    const ctx = { ...CTX, legalEntityId: month.org.legalEntityId } as WriteContext
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'ADVANCE-LEGACY-PARTIAL-VOID' })
    await seedUser({ id: APPROVER_ID, login: APPROVER_ID })
    const kernel = createOverrideService()
    const legacy = await kernel.propose({
      subjectRef: { payslip_line: slip.lineIds[0]! },
      computedValue: '100.0000',
      appliedValue: '50.0000',
      moneyEffect: '-50.0000',
      reasonCodeId,
      proposedBy: CTX.actorId,
      legalEntityId: month.org.legalEntityId,
    })
    await kernel.approve(legacy.id, APPROVER_ID, 'legacy partial override', month.org.legalEntityId)
    await kernel.apply(legacy.id, APPROVER_ID, month.org.legalEntityId)
    await inTransaction(async (tx) => {
      await tx.query(`SELECT set_config('tajwal.override_apply', 'on', true)`)
      await tx.query(
        `UPDATE payslip_line
            SET exact_amount = 50.0000, amount = 50.0000, is_override = true,
                override_id = $2, override_reason_code_id = $3, override_actor_id = $4
          WHERE id = $1`,
        [slip.lineIds[0], legacy.id, reasonCodeId, APPROVER_ID],
      )
    })

    await createPayrollOverrideService().void(legacy.id, { ...ctx, reasonCodeId } as WriteContext & { reasonCodeId: string })

    const { rows } = await ownerPool().query<{ amount: string; is_override: boolean; status: string }>(
      `SELECT pl.amount::text AS amount, pl.is_override, o.status
         FROM payslip_line pl JOIN "override" o ON o.id = pl.override_id
        WHERE pl.id = $1`,
      [slip.lineIds[0]],
    )
    expect(rows[0]?.amount).toBe('100.0000')
    expect(rows[0]?.is_override).toBe(true)
    expect(rows[0]?.status).toBe('void')
  })
})
