import { describe, expect, it } from 'vitest'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/** PD-656 / PD-374 (migration 0514; overrides/service.ts E2E-016): a frozen payment run
 * is a closed period even when its accounting_period row remains open, so a later override
 * cannot change the slip or supersede money already settled. Post-freeze corrections use
 * typed settlement components (settlement-components-typed.spec.ts and
 * recall-suspense-cleared-by-component.spec.ts); explicit reopen supersession/reassembly
 * remains covered by reopen-then-reassemble.spec.ts.
 */

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-override-after-settle',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-override-after-settle',
}

describe('p5 gate · a settled frozen payment run refuses a later override', () => {
  it('keeps the 600.00 settlement and settled slip unchanged when an override is proposed afterwards', async () => {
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
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'completed' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: 208 * HOUR,
          unitRate: '2.41935483870967741935',
          exactAmount: '600.0000',
        },
      ],
    })

    const settlements = createSettlementService()
    await freezePaymentRunForTest(run.id, { ...CTX, legalEntityId: org.legalEntityId })
    const first = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)
    await settlements.settle(first.settlement.id, CTX)

    // A proposal remains auditable, while its approval is refused against the frozen source.
    const { rows: lineRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip_line WHERE payslip_id = $1 AND line_type = 'basic'`,
      [slip.id],
    )
    const lineId = lineRows[0]?.id
    if (!lineId) throw new Error('the seeded slip has no basic line')
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVR-AFTER-SETTLE' })
    const overrides = createPayrollOverrideService()
    const entity = await defaultLegalEntityId()
    const proposer = { ...CTX, legalEntityId: entity }
    await expect(overrides.propose(
      { subject: { payslip_line: lineId }, applied_value: '210.0000', reason_code_id: reasonCodeId, note: 'القسم يقول 210' },
      proposer,
    )).rejects.toMatchObject({ code: 'PeriodClosed', status: 409 })

    const { rows: unchanged } = await ownerPool().query<{ status: string; net_payable: string; slip_status: string }>(
      `SELECT s.status, s.net_payable::text AS net_payable, p.status AS slip_status
         FROM settlement s JOIN payslip p ON p.id = ANY(s.payslip_ids) WHERE s.id = $1`,
      [first.settlement.id],
    )
    expect(unchanged[0]).toEqual({ status: 'settled', net_payable: '600.00', slip_status: 'settled' })
  })
})
