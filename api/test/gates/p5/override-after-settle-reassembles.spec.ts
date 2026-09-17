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

/**
 * `P5-FIX-09` — an override applied AFTER the person settled supersedes the settlement AND
 * frees the slips, so the month re-assembles (T27-C4 finding).
 *
 * Sources, line by line:
 *   · spec.md:606-607 (§2.17) — a superseded settlement is followed by a fresh assemble;
 *     `reopen-then-reassemble.spec.ts` pins that for the reopen path (0518's partial key).
 *   · `overrides/service.ts` `supersedeSettlement` (and its twins in
 *     `allowances/components.service.ts` and `transfers/support.ts`) marked the
 *     settlement `superseded` but left every constituent `payslip.status = 'settled'`,
 *     so `assemble()` answered «no payable slips to assemble» — the corpus harness had
 *     to reset the status itself to read a post-override net_payable.
 *   · PD-374 — a slip's STATUS may move; its money never does after a freeze.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix the second assemble threw 409 (the
 *   slip-status filter); the first settlement was already `superseded`.
 * - **Reaches the writer.** The run, the settled slip and the override are the SUBJECT
 *   (`seedPayslipFixture` is permitted for settlement specs); the second settlement and
 *   the slips' status are the services' OUTCOME.
 * - **Golden not from the SUT.** 208 → 210 h on 600 ÷ 248: +4.8387 ⇒ net 604.8387 ⇒
 *   net_payable 604.83 (INV-6's one cut).
 * - **Negative control is reachable.** The superseded settlement keeps its 600.00 and
 *   points at its successor; a service that re-used it would return the old id.
 * - **Pins sourced.** spec.md:606-607; 0510:64; 0518; PD-374; PD-405 (Δhours × unit_rate).
 * - **Tenancy probe: N/A.** In-process services, no route.
 */

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-override-after-settle',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-override-after-settle',
}

describe('p5 gate · an override after settlement frees the slips and the month re-assembles', () => {
  it('600.00 settled → basic 208 h overridden to 210 h → a NEW settlement of 604.83, the old one superseded', async () => {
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
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1 })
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
    const first = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)
    await settlements.settle(first.settlement.id, CTX)

    // The override on the settled slip's basic line: 208 → 210 h.
    const { rows: lineRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip_line WHERE payslip_id = $1 AND line_type = 'basic'`,
      [slip.id],
    )
    const lineId = lineRows[0]?.id
    if (!lineId) throw new Error('the seeded slip has no basic line')
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVR-AFTER-SETTLE' })
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ('p5-oas-approver', 'staff', 'p5-oas-approver', 'p5-oas-approver', 'active', 'spec')
       ON CONFLICT (id) DO NOTHING`,
    )
    const overrides = createPayrollOverrideService()
    const entity = await defaultLegalEntityId()
    const proposer = { ...CTX, legalEntityId: entity }
    const approver = { ...CTX, actorId: 'p5-oas-approver', legalEntityId: entity }
    const proposed = await overrides.propose(
      { subject: { payslip_line: lineId }, applied_value: '210.0000', reason_code_id: reasonCodeId, note: 'القسم يقول 210' },
      proposer,
    )
    await overrides.approve(proposed.id, approver)
    await overrides.apply(proposed.id, approver)

    const { rows: superseded } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM settlement WHERE id = $1`,
      [first.settlement.id],
    )
    expect(superseded[0]?.status, 'the override superseded the settled settlement').toBe('superseded')

    // FIX-09: the slips are free again — the month re-assembles on the post-override net.
    const second = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX)
    expect(second.settlement.id, 'a NEW settlement, never the superseded one').not.toBe(first.settlement.id)
    expect(second.settlement.net, '600 + 2 × 600/248 = 604.8387…').toBe('604.8387')
    const settled = await settlements.settle(second.settlement.id, CTX)
    expect(settled.settlement.net_payable).toBe('604.83')

    const { rows: pointer } = await ownerPool().query<{ superseded_by_settlement_id: string | null }>(
      `SELECT superseded_by_settlement_id FROM settlement WHERE id = $1`,
      [first.settlement.id],
    )
    expect(pointer[0]?.superseded_by_settlement_id, 'the predecessor names its successor (0510:64)').toBe(second.settlement.id)
  })
})
