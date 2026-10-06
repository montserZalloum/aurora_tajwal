import type { ErrorEnvelope, CloseBlockersResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedDisbursementFixture, seedLookupsFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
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
import { createTestApp, type TestApp } from '../../support/app.js'

const FREEZE_REASON = 'اعتماد النسخة النهائية قبل التسوية'

describe('PF freeze lane · final run → settlement → disbursement → close', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('requires permission and reason, settles an open month, creates P-10 file, then closes without freezing again', async () => {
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
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '600.0000' }],
    })
    const lookups = await seedLookupsFixture()
    await seedDisbursementFixture({ personId: month.person.id, bankId: lookups.bankIds[0] })

    const readOnly = await app.asStaffWith(['payroll.run.read'])
    const denied = await readOnly.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'pf-freeze-permission-denied')
      .send({ reason: FREEZE_REASON })
    expect(denied.status, denied.text).toBe(403)

    const operator = await app.asStaff()
    const missingReason = await operator.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'pf-freeze-reason-missing')
      .send({})
    expect(missingReason.status, missingReason.text).toBe(422)
    expect((missingReason.body as ErrorEnvelope).code).toBe('ValidationFailed')

    const tooShortReason = await operator.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'pf-freeze-reason-short')
      .send({ reason: 'لا' })
    expect(tooShortReason.status, tooShortReason.text).toBe(422)

    const closeBlockersPath = `/api/payroll/periods/${period.id}/close-blockers`
    const completedGate = await operator.agent.get(closeBlockersPath)
    expect(completedGate.status, completedGate.text).toBe(200)
    expect((completedGate.body as CloseBlockersResponse).workflow).toMatchObject({
      latest_payment_run_id: run.id,
      latest_payment_run_status: 'completed',
      state: 'run_not_frozen',
      ready: false,
    })
    const beforeFreezeClose = await operator.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'pf-close-refused-unfrozen')
      .send({})
    expect(beforeFreezeClose.status, beforeFreezeClose.text).toBe(409)
    expect((beforeFreezeClose.body as ErrorEnvelope).details).toMatchObject({
      workflow: { state: 'run_not_frozen' },
    })

    const frozen = await operator.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'pf-freeze-final-run')
      .send({ reason: FREEZE_REASON })
    expect(frozen.status, frozen.text).toBe(201)
    expect(frozen.body).toMatchObject({ run_id: run.id, frozen: true, status: 'frozen' })

    const { rows: freezeAudit } = await ownerPool().query<{
      actor_id: string
      action: string
      reason: string | null
      before: Record<string, unknown>
      after: Record<string, unknown>
    }>(
      `SELECT actor_id, action, reason, before, after FROM audit_event
        WHERE entity_type = 'payroll_run' AND entity_id = $1
        ORDER BY at DESC, id DESC LIMIT 1`,
      [run.id],
    )
    expect(freezeAudit[0]).toMatchObject({
      actor_id: operator.userAccountId,
      action: 'approve',
      reason: FREEZE_REASON,
      before: { status: 'completed', frozen: false },
      after: { status: 'frozen', frozen: true },
    })

    const frozenGate = await operator.agent.get(closeBlockersPath)
    expect(frozenGate.status, frozenGate.text).toBe(200)
    expect((frozenGate.body as CloseBlockersResponse).workflow).toMatchObject({
      state: 'settlement_pending',
      unsettled_slip_count: 1,
      ready: false,
    })
    const beforeSettlementClose = await operator.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'pf-close-refused-before-settlement')
      .send({})
    expect(beforeSettlementClose.status, beforeSettlementClose.text).toBe(409)
    expect((beforeSettlementClose.body as ErrorEnvelope).details).toMatchObject({
      workflow: { state: 'settlement_pending' },
    })

    const assembled = await operator.agent
      .post('/api/settlements')
      .set('Idempotency-Key', 'pf-assemble-frozen-run')
      .send({ period: P5_PERIOD_MAY, person_id: month.person.id })
    expect(assembled.status, assembled.text).toBe(201)
    const settlementId = (assembled.body as { settlement: { id: string } }).settlement.id

    const settled = await operator.agent
      .post(`/api/settlements/${settlementId}/settle`)
      .set('Idempotency-Key', 'pf-settle-open-month')
    expect(settled.status, settled.text).toBe(201)
    expect((settled.body as { settlement: { status: string } }).settlement.status).toBe('settled')

    const settledGate = await operator.agent.get(closeBlockersPath)
    expect(settledGate.status, settledGate.text).toBe(200)
    expect((settledGate.body as CloseBlockersResponse).workflow).toMatchObject({
      state: 'disbursement_pending',
      unready_instruction_count: 1,
      ready: false,
    })
    const beforeDisbursementClose = await operator.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'pf-close-refused-before-file')
      .send({})
    expect(beforeDisbursementClose.status, beforeDisbursementClose.text).toBe(409)
    expect((beforeDisbursementClose.body as ErrorEnvelope).details).toMatchObject({
      workflow: { state: 'disbursement_pending' },
    })

    const file = await operator.agent
      .post('/api/payments/files')
      .set('Idempotency-Key', 'pf-generate-payment-file')
      .send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(file.status, file.text).toBe(201)
    expect((file.body as { instruction_count: number }).instruction_count).toBe(1)

    const readyGate = await operator.agent.get(closeBlockersPath)
    expect(readyGate.status, readyGate.text).toBe(200)
    expect((readyGate.body as CloseBlockersResponse).workflow).toMatchObject({ state: 'ready', ready: true })

    const proposer = await app.asStaff()
    const approver = await app.asStaff()
    const proposed = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'pf-close-propose-after-file')
      .send({})
    expect(proposed.status, proposed.text).toBe(200)
    const approved = await approver.agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .set('Idempotency-Key', 'pf-close-approve-after-file')
      .send({})
    expect(approved.status, approved.text).toBe(200)

    const { rows: closedPeriod } = await ownerPool().query<{ status: string; snapshot_run_id: string }>(
      `SELECT status, snapshot_run_id FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    expect(closedPeriod[0]).toEqual({ status: 'closed', snapshot_run_id: run.id })
    const { rows: unchangedRun } = await ownerPool().query<{ status: string; frozen: boolean }>(
      `SELECT status, frozen FROM payroll_run WHERE id = $1`,
      [run.id],
    )
    expect(unchangedRun[0], 'P-11 snapshots the already frozen run without another freeze transition').toEqual({
      status: 'frozen',
      frozen: true,
    })
  })
})
