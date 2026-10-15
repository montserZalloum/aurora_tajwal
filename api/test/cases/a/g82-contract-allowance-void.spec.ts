import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedDisbursementFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const CTX: WriteContext = {
  actorId: 'g82-contract-allowance-void',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'g82-contract-allowance-void',
}

async function monthWithAllowance(app: TestApp) {
  await seedPayrollRuleLayer()
  await seedTaxBracketsFixture()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    ssEnrolled: false,
  })
  const { agent } = await app.asStaff()
  const created = await agent.post(`/api/contracts/${month.contract.id}/allowances`).send({
    scope: 'personal',
    amount: '40.0000',
    valid_from: '2026-05-01',
    reason: 'G-82 mis-keyed allowance witness',
  })
  expect(created.status, created.text).toBe(201)
  return { month, allowanceId: created.body.id as string }
}

describe('G-82 · void a mis-keyed contract allowance', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('audits a reasoned void before payroll and the next payment run has no allowance line', async () => {
    const { month, allowanceId } = await monthWithAllowance(app)
    const { agent } = await app.asStaff()
    const voided = await agent
      .post(`/api/contracts/${month.contract.id}/allowances/${allowanceId}/void`)
      .send({ reason: 'أُدخل البدل على العقد الخطأ قبل احتسابه' })

    expect(voided.status, voided.text).toBe(201)
    expect(voided.body).toMatchObject({ id: allowanceId, voided_by: expect.any(String) })
    expect(voided.body.voided_at).toBeTruthy()
    const { rows: audit } = await ownerPool().query<{ reason: string; old_voided_at: string | null; new_voided_at: string | null }>(
      `SELECT reason, before->>'voided_at' AS old_voided_at, after->>'voided_at' AS new_voided_at
         FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1
        ORDER BY at DESC LIMIT 1`,
      [month.contract.id],
    )
    expect(audit[0]?.old_voided_at).toBeNull()
    expect(audit[0]?.new_voided_at).toBeTruthy()
    expect(audit[0]?.reason).toContain('أُدخل البدل')

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2',
      [run.run_id, month.person.id],
    )
    const lines = await payslipLines(slips[0]!.id)
    expect(lines.some((line) => String(line.line_type).startsWith('allowance_'))).toBe(false)
  })

  it('refuses to void after a run containing the allowance is settled', async () => {
    const { month, allowanceId } = await monthWithAllowance(app)
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollRunService().freeze(run.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    await seedDisbursementFixture({ personId: month.person.id, bankId: month.lookups.bankIds[0] })
    const assembled = await createSettlementService().assemble(
      { period: P5_PERIOD_MAY, person_id: month.person.id },
      CTX,
    )
    await createSettlementService().settle(assembled.settlement.id, CTX)

    const { agent } = await app.asStaff()
    const refused = await agent
      .post(`/api/contracts/${month.contract.id}/allowances/${allowanceId}/void`)
      .send({ reason: 'محاولة بعد التسوية' })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(refused.body)).toContain('إنهاء')
    const { rows } = await ownerPool().query<{ voided_at: string | null }>(
      'SELECT voided_at::text AS voided_at FROM contract_allowance WHERE id = $1',
      [allowanceId],
    )
    expect(rows[0]?.voided_at).toBeNull()
  })

  it('refuses to void an allowance whose window touches a closed accounting month', async () => {
    const { month, allowanceId } = await monthWithAllowance(app)
    await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
    })
    const { agent } = await app.asStaff()
    const refused = await agent
      .post(`/api/contracts/${month.contract.id}/allowances/${allowanceId}/void`)
      .send({ reason: 'محاولة بعد إقفال الشهر' })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(refused.body)).toContain('إنهاء')
  })
})
