import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollOverrideService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createLocalVolumeObjectStore } from '../../../src/platform/object-store/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedPayrollMonthFixture, seedAccountingPeriodFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const CTX = {
  actorId: 'p5-override-status-proposer',
  actorRole: 'payroll_accountant',
  realm: 'staff' as const,
  requestId: 'p5-override-status-filters',
}

describe('p5 gate · only applied overrides enter a rerun snapshot', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('does not reapply approved or voided overrides and serializes an empty applied list', async () => {
    await seedPayrollRuleLayer()
    const approvedMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      ssEnrolled: false,
      approvalState: 'unsigned',
    })
    const voidedMonth = await seedPayrollMonthFixture({
      org: approvedMonth.org,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      ssEnrolled: false,
      approvalState: 'unsigned',
    })
    await completeDepartmentDaysFixture({ departmentId: approvedMonth.department.id, yearMonth: P5_PERIOD_MAY })
    const period = await seedAccountingPeriodFixture({
      departmentId: approvedMonth.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const first = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: lineRows } = await ownerPool().query<{
      id: string
      employment_contract_id: string
    }>(
      `SELECT l.id, p.employment_contract_id FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND l.line_type = 'basic'`,
      [first.run_id],
    )
    const lineFor = (contractId: string) => lineRows.find((line) => line.employment_contract_id === contractId)?.id
    const approvedLine = lineFor(approvedMonth.contract.id)
    const voidedLine = lineFor(voidedMonth.contract.id)
    expect(approvedLine).toBeTruthy()
    expect(voidedLine).toBeTruthy()

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'STATUS-FILTER' })
    const voidReasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'STATUS-VOID' })
    const overrides = createPayrollOverrideService()
    const approved = await overrides.propose(
      { subject: { payslip_line: approvedLine! }, applied_value: '210.0000', reason_code_id: reasonCodeId, note: null },
      CTX,
    )
    await overrides.approve(approved.id, { ...CTX, actorId: 'p5-override-status-approver' })
    const voided = await overrides.propose(
      { subject: { payslip_line: voidedLine! }, applied_value: '210.0000', reason_code_id: reasonCodeId, note: null },
      CTX,
    )
    await overrides.approve(voided.id, { ...CTX, actorId: 'p5-override-status-approver' })
    await overrides.apply(voided.id, CTX)
    const voidContext = { ...CTX, reasonCodeId: voidReasonCodeId }
    await overrides.void(voided.id, voidContext)

    const rerun = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: rerunLines } = await ownerPool().query<{
      employment_contract_id: string
      is_override: boolean
      override_id: string | null
    }>(
      `SELECT p.employment_contract_id, l.is_override, l.override_id
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND l.line_type = 'basic'`,
      [rerun.run_id],
    )
    expect(rerunLines).toHaveLength(2)
    expect(rerunLines.every((line) => !line.is_override && line.override_id === null)).toBe(true)

    const { rows: snapshots } = await ownerPool().query<{
      storage_key: string
      row_counts: Record<string, number>
    }>(
      `SELECT storage_key, row_counts FROM payroll_input_snapshot WHERE payroll_run_id = $1`,
      [rerun.run_id],
    )
    expect(snapshots[0]?.row_counts['override'], 'approved and voided decisions are excluded').toBe(0)
    const object = await createLocalVolumeObjectStore().get(snapshots[0]!.storage_key)
    const storedInputs = JSON.parse(new TextDecoder().decode(object.bytes)) as Array<{
      applied_overrides?: unknown[]
    }>
    expect(storedInputs.every((input) => Array.isArray(input.applied_overrides) && input.applied_overrides.length === 0)).toBe(
      true,
    )
  })
})
