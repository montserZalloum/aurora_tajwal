import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { objectStoreRoot } from '../../../src/platform/object-store/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedDisbursementFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedPaymentFileFixture,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const FREEZE_REASON = 'تجميد نسخة الدفع النهائية'
const IBAN = 'JO94CBJO0010000000000131000302'

let app: TestApp
let objectRoot: string
let previousObjectRoot: string | undefined

beforeAll(async () => {
  app = await createTestApp()
  previousObjectRoot = process.env['TAJWAL_OBJECT_ROOT']
  objectRoot = await mkdtemp(join(process.cwd(), '.gdp-frozen-files-'))
  process.env['TAJWAL_OBJECT_ROOT'] = objectRoot
})

afterAll(async () => {
  await app?.close()
  if (previousObjectRoot === undefined) delete process.env['TAJWAL_OBJECT_ROOT']
  else process.env['TAJWAL_OBJECT_ROOT'] = previousObjectRoot
  if (objectRoot) await rm(objectRoot, { recursive: true, force: true })
})

async function startRun(
  agent: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
  accountingPeriodId: string,
  versionKind: 'audit' | 'post_audit' | 'payment',
  key: string,
): Promise<string> {
  const response = await agent
    .post('/api/payroll/runs')
    .set('Idempotency-Key', key)
    .send({ accounting_period_id: accountingPeriodId, version_kind: versionKind })
  expect(response.status, response.text).toBe(201)
  return String(response.body.run_id)
}

async function freezeRun(
  agent: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
  runId: string,
  key: string,
): Promise<void> {
  const response = await agent
    .post(`/api/payroll/runs/${runId}/freeze`)
    .set('Idempotency-Key', key)
    .send({ reason: FREEZE_REASON })
  expect(response.status, response.text).toBe(201)
  expect(response.body).toMatchObject({ run_id: runId, status: 'frozen', frozen: true })
}

async function startInitialPayment(
  agent: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
  periodId: string,
  prefix: string,
): Promise<string> {
  await startRun(agent, periodId, 'audit', `${prefix}-audit`)
  await startRun(agent, periodId, 'post_audit', `${prefix}-post-audit`)
  const runId = await startRun(agent, periodId, 'payment', `${prefix}-payment`)
  await freezeRun(agent, runId, `${prefix}-freeze`)
  return runId
}

async function storedFileBytes(fileId: string): Promise<{ bytes: Buffer; storageKey: string; sha256: string }> {
  const { rows } = await ownerPool().query<{ storage_key: string; sha256: string }>(
    'SELECT storage_key, sha256 FROM payment_file WHERE id = $1', [fileId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no payment_file ${fileId}`)
  return { bytes: await readFile(join(objectStoreRoot(), row.storage_key)), storageKey: row.storage_key, sha256: row.sha256 }
}

describe('G-82 · frozen payment input change recovery', () => {
  it('keeps an unchanged transmitted person disbursed when a coworker alone changes', async () => {
    await seedPayrollRuleLayer()
    const changed = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      classify: false,
      workedDays: [],
    })
    const unchanged = await seedPayrollMonthFixture({
      org: changed.org,
      departmentId: changed.department.id,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '250.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: changed.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const allowance = await seedContractAllowanceFixture({
      contractId: changed.contract.id,
      allowanceTypeId: changed.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '20.0000',
      validFrom: '2026-05-01',
    })
    await seedDisbursementFixture({ n: 782, personId: changed.person.id, bankId: changed.lookups.bankIds[0] })
    await seedDisbursementFixture({ n: 783, personId: unchanged.person.id, bankId: changed.lookups.bankIds[0] })
    const original = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', sequence: 1, status: 'frozen' })
    const oldChangedSlip = await seedPayslipFixture({
      payrollRunId: original.id, personId: changed.person.id, contractId: changed.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '300.0000', deductions: '0.0000', net: '300.0000',
    })
    const oldUnchangedSlip = await seedPayslipFixture({
      payrollRunId: original.id, personId: unchanged.person.id, contractId: unchanged.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '250.0000', deductions: '0.0000', net: '250.0000',
    })
    const oldChangedSettlement = await seedSettlementFixture({
      personId: changed.person.id, periodRef: P5_PERIOD_MAY, payslipIds: [oldChangedSlip.id],
      gross: '300.0000', deductions: '0.0000', net: '300.0000', settled: true,
    })
    const oldUnchangedSettlement = await seedSettlementFixture({
      personId: unchanged.person.id, periodRef: P5_PERIOD_MAY, payslipIds: [oldUnchangedSlip.id],
      gross: '250.0000', deductions: '0.0000', net: '250.0000', settled: true,
    })
    const changedInstruction = await seedPaymentInstructionFixture({
      settlementId: oldChangedSettlement.id, personId: changed.person.id, channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'CHANGED WORKER' },
    })
    const unchangedInstruction = await seedPaymentInstructionFixture({
      settlementId: oldUnchangedSettlement.id, personId: unchanged.person.id, channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'UNCHANGED WORKER' },
    })
    await seedPaymentFileFixture({
      channel: 'bank', scopeRef: P5_PERIOD_MAY,
      instructionIds: [changedInstruction.id, unchangedInstruction.id], status: 'transmitted',
    })

    await ownerPool().query('UPDATE contract_allowance SET amount = 30 WHERE id = $1', [allowance.id])
    const successor = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', sequence: 2, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: changed.person.id, contractId: changed.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '310.0000', deductions: '0.0000', net: '310.0000',
    })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: unchanged.person.id, contractId: unchanged.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '250.0000', deductions: '0.0000', net: '250.0000',
    })
    const operator = await app.asStaff()
    await freezeRun(operator.agent, successor.id, 'g82-two-paid-people-successor-freeze')
    const originalRunId = original.id
    const successorRunId = successor.id

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const rows = listed.body.rows as Array<Record<string, unknown>>
    const successorRows = rows.filter((row) => row['new_payroll_run_id'] === successorRunId)
    expect(successorRows).toHaveLength(2)
    const unchangedRow = successorRows.find((row) => row['person_id'] === unchanged.person.id)
    expect(unchangedRow).toMatchObject({
      old_net: '250.0000',
      new_net: '250.0000',
      signed_delta: '0.0000',
      status: 'acknowledged',
    })
    expect(successorRows.some((row) => row['person_id'] === changed.person.id)).toBe(true)

    const changedRow = successorRows.find((row) => row['person_id'] === changed.person.id)
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_TWO_PAID_ACK' })
    const acknowledged = await operator.agent
      .post(`/api/payroll/transmitted-differences/${changedRow?.['id']}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار الفرق بعد التحويل' })
    expect(acknowledged.status, acknowledged.text).toBe(200)

    const readiness = await operator.agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({ state: 'ready', ready: true })
    expect(originalRunId).not.toBe(successorRunId)
  })

  it('withdraws a proposed month, voids its generated file, recomputes, and closes without editing the frozen snapshot', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.7700',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '80.0000',
      validFrom: '2026-05-01',
    })
    await seedDisbursementFixture({ personId: month.person.id, bankId: month.lookups.bankIds[0] })
    const operator = await app.asStaff()
    const originalRunId = await startInitialPayment(operator.agent, period.id, 'g82-proposed-generated')
    const assembled = await operator.agent.post('/api/settlements').send({ person_id: month.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(201)
    const settlementId = String(assembled.body.settlement.id)
    const settled = await operator.agent.post(`/api/settlements/${settlementId}/settle`).send({})
    expect(settled.status, settled.text).toBe(201)

    const generated = await operator.agent.post('/api/payments/files').send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(generated.status, generated.text).toBe(201)
    const oldFileId = String(generated.body.id)
    const oldFileBytes = await storedFileBytes(oldFileId)

    const closeProposal = await operator.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(closeProposal.status, closeProposal.text).toBe(200)

    const before = await ownerPool().query(
      `SELECT to_jsonb(s) AS input_snapshot,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(p)) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS payslips,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(pl)) FILTER (WHERE pl.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM payroll_run r
         LEFT JOIN payroll_input_snapshot s ON s.id = r.input_snapshot_id
         LEFT JOIN payslip p ON p.payroll_run_id = r.id
         LEFT JOIN payslip_line pl ON pl.payslip_id = p.id
        WHERE r.id = $1 GROUP BY r.id, s.id`,
      [originalRunId],
    )

    await ownerPool().query('UPDATE contract_allowance SET amount = 90 WHERE id = $1', [allowance.id])
    const blockedApproval = await (await app.asStaff()).agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .send({})
    expect(blockedApproval.status, blockedApproval.text).toBe(409)
    expect(blockedApproval.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: originalRunId })

    const withdrawn = await operator.agent.post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .send({ note: 'إعادة الاحتساب بعد تعديل العلاوة' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    const voidReasonId = await seedReasonCode({ domain: 'payroll', code: 'G82_VOID_GENERATED' })
    const voided = await operator.agent.post(`/api/payments/files/${oldFileId}/void`).send({ reason_code_id: voidReasonId })
    expect(voided.status, voided.text).toBe(201)

    const successorRunId = await startRun(operator.agent, period.id, 'payment', 'g82-proposed-generated-successor')
    await freezeRun(operator.agent, successorRunId, 'g82-proposed-generated-successor-freeze')
    const successorSlipState = await ownerPool().query<{ id: string; status: string; gross: string; net: string }>(
      `SELECT id, status, gross::text AS gross, net::text AS net FROM payslip WHERE payroll_run_id = $1`, [successorRunId],
    )
    expect(successorSlipState.rows, `successor ${successorRunId} has no payslip: ${JSON.stringify(successorSlipState.rows)}`).not.toHaveLength(0)
    expect(successorSlipState.rows.map((row) => row.status)).toEqual(['settled'])
    const refreshed = await operator.agent.get(`/api/settlements/${settlementId}`)
    expect(refreshed.status, refreshed.text).toBe(200)
    expect(refreshed.body.settlement.payslip_ids).not.toContain(before.rows[0]!.payslips[0]!.id)
    expect(refreshed.body.settlement.payslip_ids).toEqual(successorSlipState.rows.map((row) => row.id))
    const refreshedSettlement = await operator.agent.post(`/api/settlements/${settlementId}/settle`).send({})
    expect(refreshedSettlement.status, refreshedSettlement.text).toBe(201)
    const newFile = await operator.agent.post('/api/payments/files').send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(newFile.status, newFile.text).toBe(201)

    const newProposal = await operator.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(newProposal.status, newProposal.text).toBe(200)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/payroll/periods/${period.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)

    const after = await ownerPool().query(
      `SELECT to_jsonb(s) AS input_snapshot,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(p)) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS payslips,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(pl)) FILTER (WHERE pl.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM payroll_run r
         LEFT JOIN payroll_input_snapshot s ON s.id = r.input_snapshot_id
         LEFT JOIN payslip p ON p.payroll_run_id = r.id
         LEFT JOIN payslip_line pl ON pl.payslip_id = p.id
        WHERE r.id = $1 GROUP BY r.id, s.id`,
      [originalRunId],
    )
    expect(after.rows).toEqual(before.rows)
    expect((await ownerPool().query<{ input_change_at: Date | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1', [originalRunId],
    )).rows[0]?.input_change_at).not.toBeNull()
    expect(await storedFileBytes(oldFileId)).toEqual(oldFileBytes)
    expect((await ownerPool().query<{ status: string }>('SELECT status FROM payment_file WHERE id = $1', [oldFileId])).rows[0]?.status).toBe('voided')
    expect((await ownerPool().query<{ status: string }>('SELECT status FROM accounting_period WHERE id = $1', [period.id])).rows[0]?.status).toBe('closed')
  })

  it('recovers an outdated frozen payment with no settlement through a fresh sequence and successful close', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.7700',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '80.0000',
      validFrom: '2026-05-01',
    })
    await seedDisbursementFixture({ personId: month.person.id, bankId: month.lookups.bankIds[0] })
    const operator = await app.asStaff()
    const oldRunId = await startInitialPayment(operator.agent, period.id, 'g82-no-settlement')
    const before = await ownerPool().query(
      `SELECT to_jsonb(snapshot) AS input_snapshot,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(p)) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS payslips,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(pl)) FILTER (WHERE pl.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM payroll_run r
         LEFT JOIN payroll_input_snapshot snapshot ON snapshot.id = r.input_snapshot_id
         LEFT JOIN payslip p ON p.payroll_run_id = r.id
         LEFT JOIN payslip_line pl ON pl.payslip_id = p.id
        WHERE r.id = $1 GROUP BY r.id, snapshot.id`,
      [oldRunId],
    )

    await ownerPool().query('UPDATE contract_allowance SET amount = 90 WHERE id = $1', [allowance.id])
    const blockedReadiness = await operator.agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(blockedReadiness.status, blockedReadiness.text).toBe(200)
    expect(blockedReadiness.body.workflow).toMatchObject({
      latest_payment_run_id: oldRunId,
      state: 'input_changed_after_freeze',
      ready: false,
      reason: 'payroll_run_input_changed_after_freeze',
    })
    const blockedProposal = await operator.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(blockedProposal.status, blockedProposal.text).toBe(409)
    expect(blockedProposal.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: oldRunId })

    const newRunId = await startRun(operator.agent, period.id, 'payment', 'g82-no-settlement-successor')
    await freezeRun(operator.agent, newRunId, 'g82-no-settlement-successor-freeze')
    const current = await ownerPool().query<{
      allowance_fingerprint: string | null
      gross: string
      deductions: string
      net: string
    }>(
      `SELECT snapshot.allowance_fingerprint, p.gross::text AS gross,
              p.deductions::text AS deductions, p.net::text AS net
         FROM payroll_run r
         JOIN payroll_input_snapshot snapshot ON snapshot.id = r.input_snapshot_id
         JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1`,
      [newRunId],
    )
    // Written-rule oracle: 300.7700 basic + 90.0000 recurring allowance = 390.7700 gross;
    // A-6's 7.5% employee SS on 300.7700 is 22.5577, leaving 368.2123 net.
    expect(current.rows[0]).toMatchObject({ gross: '390.7700', deductions: '22.5577', net: '368.2123' })
    expect(current.rows[0]?.allowance_fingerprint).toBeTruthy()

    const assembled = await operator.agent.post('/api/settlements').send({ person_id: month.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(201)
    const settlementId = String(assembled.body.settlement.id)
    const settled = await operator.agent.post(`/api/settlements/${settlementId}/settle`).send({})
    expect(settled.status, settled.text).toBe(201)
    const generated = await operator.agent.post('/api/payments/files').send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(generated.status, generated.text).toBe(201)
    const proposed = await operator.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(proposed.status, proposed.text).toBe(200)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/payroll/periods/${period.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)

    const after = await ownerPool().query(
      `SELECT to_jsonb(snapshot) AS input_snapshot,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(p)) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS payslips,
              COALESCE(jsonb_agg(DISTINCT to_jsonb(pl)) FILTER (WHERE pl.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM payroll_run r
         LEFT JOIN payroll_input_snapshot snapshot ON snapshot.id = r.input_snapshot_id
         LEFT JOIN payslip p ON p.payroll_run_id = r.id
         LEFT JOIN payslip_line pl ON pl.payslip_id = p.id
        WHERE r.id = $1 GROUP BY r.id, snapshot.id`,
      [oldRunId],
    )
    expect(after.rows).toEqual(before.rows)
    const originalMarker = (await ownerPool().query<{ input_change_at: Date | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1', [oldRunId],
    )).rows[0]?.input_change_at
    expect(originalMarker).not.toBeNull()
    await expect(ownerPool().query(
      'UPDATE payroll_run SET input_change_at = NULL WHERE id = $1', [oldRunId],
    )).rejects.toMatchObject({ code: 'P5004' })
    expect((await ownerPool().query<{ status: string }>(
      'SELECT status FROM accounting_period WHERE id = $1', [period.id],
    )).rows[0]?.status).toBe('closed')
  })

  it('keeps transmitted money final, blocks on an open difference, acknowledges it, closes, and links a later G-19 proposal', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.7700',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '80.0000',
      validFrom: '2026-05-01',
    })
    await seedDisbursementFixture({ personId: month.person.id, bankId: month.lookups.bankIds[0] })
    const operator = await app.asStaff()
    const oldRunId = await startInitialPayment(operator.agent, period.id, 'g82-transmitted')
    const assembled = await operator.agent.post('/api/settlements').send({ person_id: month.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(201)
    const oldSettlementId = String(assembled.body.settlement.id)
    const settled = await operator.agent.post(`/api/settlements/${oldSettlementId}/settle`).send({})
    expect(settled.status, settled.text).toBe(201)
    const oldInstructionId = String(settled.body.payment_instruction_id)
    const generated = await operator.agent.post('/api/payments/files').send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(generated.status, generated.text).toBe(201)
    const transmittedFileId = String(generated.body.id)
    const transmitted = await operator.agent.post(`/api/payments/files/${transmittedFileId}/transmit`).send({})
    expect(transmitted.status, transmitted.text).toBe(201)
    const beforeMoney = await ownerPool().query(
      `SELECT to_jsonb(s) AS settlement, to_jsonb(i) AS instruction, to_jsonb(f) AS file
         FROM settlement s JOIN payment_instruction i ON i.settlement_id = s.id
         JOIN payment_file f ON f.id = i.payment_file_id
        WHERE s.id = $1`,
      [oldSettlementId],
    )
    const beforeBytes = await storedFileBytes(transmittedFileId)
    const oldNet = String(beforeMoney.rows[0]!.settlement.net)
    expect(oldNet).toBe('358.2123')

    await ownerPool().query('UPDATE contract_allowance SET amount = 90 WHERE id = $1', [allowance.id])
    const successorRunId = await startRun(operator.agent, period.id, 'payment', 'g82-transmitted-successor')
    await freezeRun(operator.agent, successorRunId, 'g82-transmitted-successor-freeze')
    const currentSlip = await ownerPool().query<{ gross: string; net: string }>(
      `SELECT gross::text AS gross, net::text AS net FROM payslip WHERE payroll_run_id = $1`, [successorRunId],
    )
    // Written-rule oracle: 300.7700 basic + 90.0000 recurring allowance gives 390.7700
    // gross. A-6's 7.5% SS on the unchanged 300.7700 registered wage is 22.5577, so net
    // is 368.2123; the changed allowance therefore makes the transmitted delta +10.0000.
    expect(currentSlip.rows[0]?.gross).toBe('390.7700')
    expect(currentSlip.rows[0]?.net).toBe('368.2123')

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const difference = (listed.body.rows as Array<Record<string, unknown>>).find((row) => row['new_payroll_run_id'] === successorRunId)
    expect(difference).toMatchObject({
      old_settlement_id: oldSettlementId,
      transmitted_file_id: transmittedFileId,
      // The bank instruction sent TRUNC(net_payable, 2), not the slip's 4-dp net.
      old_net: '358.2100',
      new_net: '368.2123',
      signed_delta: '10.0000',
      status: 'open',
      carry_status: 'open',
    })
    const differenceId = String(difference?.['id'])
    const readiness = await operator.agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({ state: 'transmitted_difference_pending', ready: false, open_transmitted_difference_count: 1 })
    const blockedClose = await operator.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(blockedClose.status, blockedClose.text).toBe(409)
    expect(blockedClose.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_TRANSMITTED_ACK' })
    const readOnly = await app.asStaffWith(['payroll.settlement.read'])
    const denied = await readOnly.agent.post(`/api/payroll/transmitted-differences/${differenceId}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار الفرق بعد التحويل' })
    expect(denied.status, denied.text).toBe(403)
    const noReason = await operator.agent.post(`/api/payroll/transmitted-differences/${differenceId}/acknowledge`)
      .send({ reason_code_id: reasonCodeId })
    expect(noReason.status, noReason.text).toBe(422)
    const acknowledged = await operator.agent.post(`/api/payroll/transmitted-differences/${differenceId}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار فرق التحويل ومعالجته لاحقاً كفروقات' })
    expect(acknowledged.status, acknowledged.text).toBe(200)

    const afterAckReadiness = await operator.agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(afterAckReadiness.body.workflow).toMatchObject({ state: 'ready', ready: true })
    const proposed = await operator.agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(proposed.status, proposed.text).toBe(200)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/payroll/periods/${period.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)

    const july = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-07', status: 'open' })
    const julyRun = await seedPayrollRunFixture({ accountingPeriodId: july.id, versionKind: 'payment', status: 'completed' })
    const julySlip = await seedPayslipFixture({
      payrollRunId: julyRun.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: '2026-07',
      gross: '300.0000',
      deductions: '0.0000',
      net: '300.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '300.0000' }],
    })
    const component = await operator.agent.post('/api/settlement-components').send({
      payslip_id: julySlip.id,
      settlement_category_id: month.lookups.settlementCategoryIds[0]!,
      payroll_transmitted_difference_id: differenceId,
      amount: '10.0000',
      target_period: '2026-07',
      reason: 'فرق علاوة أُرسل بعد تجميد الدفعة السابقة',
    })
    expect(component.status, component.text).toBe(201)
    const linked = await operator.agent.get('/api/payroll/transmitted-differences')
    expect((linked.body.rows as Array<Record<string, unknown>>).find((row) => row['id'] === differenceId)).toMatchObject({
      status: 'acknowledged',
      carry_status: 'linked',
      settlement_component_id: component.body.id,
    })

    const afterMoney = await ownerPool().query(
      `SELECT to_jsonb(s) AS settlement, to_jsonb(i) AS instruction, to_jsonb(f) AS file
         FROM settlement s JOIN payment_instruction i ON i.settlement_id = s.id
         JOIN payment_file f ON f.id = $2
        WHERE s.id = $1`,
      [oldSettlementId, transmittedFileId],
    )
    expect(afterMoney.rows).toEqual(beforeMoney.rows)
    expect(await storedFileBytes(transmittedFileId)).toEqual(beforeBytes)
    const { rows: oldRunRows } = await ownerPool().query<{ input_change_at: Date | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1', [oldRunId],
    )
    expect(oldRunRows[0]?.input_change_at).not.toBeNull()
    expect(oldInstructionId).toBe(String(beforeMoney.rows[0]!.instruction.id))
  })

  it('auto-acknowledges an exactly zero transmitted difference without a human step', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '100.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '10.0000',
      validFrom: '2026-05-01',
    })
    const oldRun = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'frozen' })
    const oldSlip = await seedPayslipFixture({
      payrollRunId: oldRun.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '100.0000', deductions: '0.0000', net: '100.0000',
    })
    const oldSettlement = await seedSettlementFixture({
      personId: month.person.id, periodRef: P5_PERIOD_MAY, payslipIds: [oldSlip.id],
      gross: '100.0000', deductions: '0.0000', net: '100.0000', settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: oldSettlement.id, personId: month.person.id, channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'WORKER' },
    })
    await seedPaymentFileFixture({ channel: 'bank', scopeRef: P5_PERIOD_MAY, instructionIds: [instruction.id], status: 'transmitted' })
    await ownerPool().query('UPDATE contract_allowance SET amount = 11 WHERE id = $1', [allowance.id])

    const successor = await seedPayrollRunFixture({
      accountingPeriodId: period.id, versionKind: 'payment', sequence: 2, status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '100.0000', deductions: '0.0000', net: '100.0000',
    })
    const operator = await app.asStaff()
    await freezeRun(operator.agent, successor.id, 'g82-zero-delta-freeze')

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const difference = (listed.body.rows as Array<Record<string, unknown>>).find((row) => row['new_payroll_run_id'] === successor.id)
    expect(difference).toMatchObject({
      old_net: '100.0000', new_net: '100.0000', signed_delta: '0.0000',
      status: 'acknowledged', carry_status: 'acknowledged',
      acknowledged_by: null, acknowledged_at: expect.any(String),
      reason_code_id: null, note: null,
    })
    const { rows: events } = await ownerPool().query<{ action: string }>(
      'SELECT action FROM payroll_transmitted_difference_event WHERE transmitted_difference_id = $1',
      [difference?.['id']],
    )
    expect(events).toEqual([{ action: 'auto_acknowledged' }])
  })
})
