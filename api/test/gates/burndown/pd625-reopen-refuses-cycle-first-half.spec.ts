import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-625 — reopening a closed month that holds only a NON-FINAL half of a free-date
 * cross-month cycle settlement is REFUSED (409 `CycleSettlementSpansPeriod`), naming the
 * month where the settlement is booked (the cycle's END month, PD-441). Nothing moves:
 * the period stays `closed`, the settlement stays `settled`.
 *
 * Negative control: the SAME shape with a settlement booked in the reopened month itself
 * (an ordinary monthly settlement) reopens and supersedes, as before.
 */
describe('PD-625 · reopen refuses a month holding a cycle settlement’s first half', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  async function world(settlementPeriodRef: string) {
    await seedPayrollRuleLayer()
    const april = await seedPayrollMonthFixture({
      period: '2026-04',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const departmentId = april.contract.departmentId
    if (!departmentId) throw new Error('fixture contract needs a department')
    const period = await seedAccountingPeriodFixture({
      departmentId,
      yearMonth: '2026-04',
      status: 'closed',
    })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const aprilSlip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: april.person.id,
      contractId: april.contract.id,
      periodRef: '2026-04',
      gross: '100.0000',
      deductions: '0.0000',
      net: '100.0000',
      status: 'settled',
    })
    const settlement = await seedSettlementFixture({
      personId: april.person.id,
      periodRef: settlementPeriodRef,
      payslipIds: [aprilSlip.id],
      gross: '100.0000',
      deductions: '0.0000',
      net: '100.0000',
      settled: true,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'REOPEN' })
    return { period, settlement, reasonCodeId }
  }

  it('refuses 409 naming the settlement’s end month; nothing moves', async () => {
    const { period, settlement, reasonCodeId } = await world('2026-05')
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'pd625-refused')
      .send({ reason_code_id: reasonCodeId })

    expect(response.status, response.text).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('CycleSettlementSpansPeriod')
    expect(envelope.message_ar).toContain('2026-05')
    expect(envelope.message_ar).toContain('2026-04')

    const { rows: periods } = await ownerPool().query<{ status: string; reopened_count: number }>(
      `SELECT status, reopened_count FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    expect(periods[0]?.status, 'no partial reopen').toBe('closed')
    expect(periods[0]?.reopened_count).toBe(0)
    const { rows: settlements } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM settlement WHERE id = $1`,
      [settlement.id],
    )
    expect(settlements[0]?.status, 'no implicit whole-cycle supersede').toBe('settled')
  })

  it('control: a settlement booked in the reopened month itself reopens and supersedes', async () => {
    const { period, settlement, reasonCodeId } = await world('2026-04')
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'pd625-control')
      .send({ reason_code_id: reasonCodeId })

    expect(response.status, response.text).toBe(200)
    const { rows: settlements } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM settlement WHERE id = $1`,
      [settlement.id],
    )
    expect(settlements[0]?.status).toBe('superseded')
  })
})
