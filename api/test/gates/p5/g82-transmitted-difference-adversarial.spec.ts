import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedDisbursementFixture } from '../../fixtures/p1/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedPayCycleFixture,
  seedPaymentFileFixture,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { createApprovedComponent } from '../../support/approved-component.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'

const FREEZE_REASON = 'تجميد نسخة الدفع النهائية'
const IBAN = 'JO94CBJO0010000000000131000302'
const LINK_CARRY_CTX: WriteContext = {
  actorId: 'g82-linked-component-carry',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'g82-linked-component-carry',
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

async function seedTransmittedBase(
  oldNet = '100.0000',
  options: { org?: Parameters<typeof seedPayrollMonthFixture>[0]['org']; departmentId?: string } = {},
) {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '300.0000',
    classify: false,
    workedDays: [],
    ...(options.org === undefined ? {} : { org: options.org }),
    ...(options.departmentId === undefined ? {} : { departmentId: options.departmentId }),
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
    status: 'open',
  })
  const allowance = await seedContractAllowanceFixture({
    contractId: month.contract.id,
    allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
    scope: 'general',
    amount: '10.0000',
    validFrom: '2026-05-01',
  })
  const oldRun = await seedPayrollRunFixture({
    accountingPeriodId: period.id,
    versionKind: 'payment',
    sequence: 1,
    status: 'frozen',
  })
  const oldSlip = await seedPayslipFixture({
    payrollRunId: oldRun.id,
    personId: month.person.id,
    contractId: month.contract.id,
    periodRef: P5_PERIOD_MAY,
    gross: oldNet,
    deductions: '0.0000',
    net: oldNet,
  })
  const settlement = await seedSettlementFixture({
    personId: month.person.id,
    periodRef: P5_PERIOD_MAY,
    payslipIds: [oldSlip.id],
    gross: oldNet,
    deductions: '0.0000',
    net: oldNet,
    settled: true,
  })
  const instruction = await seedPaymentInstructionFixture({
    settlementId: settlement.id,
    personId: month.person.id,
    channel: 'bank',
    channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'WORKER' },
  })
  const file = await seedPaymentFileFixture({
    channel: 'bank',
    scopeRef: P5_PERIOD_MAY,
    instructionIds: [instruction.id],
    status: 'transmitted',
  })
  return { month, period, allowance, oldRun, oldSlip, settlement, instruction, file }
}

async function freezeSuccessorForBase(
  agent: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
  base: Awaited<ReturnType<typeof seedTransmittedBase>>,
  sequence: number,
  net: string | null,
  key: string,
): Promise<{ runId: string; payslipId: string | null }> {
  const run = await seedPayrollRunFixture({
    accountingPeriodId: base.period.id,
    versionKind: 'payment',
    sequence,
    status: 'completed',
  })
  let payslipId: string | null = null
  if (net !== null) {
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: base.month.person.id,
      contractId: base.month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: net,
      deductions: '0.0000',
      net,
    })
    payslipId = slip.id
  }
  const frozen = await agent.post(`/api/payroll/runs/${run.id}/freeze`)
    .set('Idempotency-Key', `${key}-freeze`)
    .send({ reason: FREEZE_REASON })
  expect(frozen.status, frozen.text).toBe(201)
  return { runId: run.id, payslipId }
}

describe('G-82 · transmitted-difference adversarial review', () => {
  it.each([
    { linkedBeforeNextChange: false, expectedDelta: '15.0000', firstStatus: 'superseded' },
    { linkedBeforeNextChange: true, expectedDelta: '5.0000', firstStatus: 'acknowledged' },
  ])('keeps the total carried amount at the true $expectedDelta after successive changes (linked=$linkedBeforeNextChange)', async ({
    linkedBeforeNextChange,
    expectedDelta,
    firstStatus,
  }) => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const first = await freezeSuccessorForBase(operator.agent, base, 2, '110.0000', 'g82-double-carry-first')
    const firstRowResponse = await operator.agent.get('/api/payroll/transmitted-differences')
    const firstRow = (firstRowResponse.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === first.runId)
    expect(firstRow).toMatchObject({ signed_delta: '10.0000', status: 'open' })

    if (linkedBeforeNextChange) {
      const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_CARRY_ACK' })
      const acknowledged = await operator.agent
        .post(`/api/payroll/transmitted-differences/${firstRow?.['id']}/acknowledge`)
        .send({ reason_code_id: reasonCodeId, note: 'إقرار الفرق المرحل' })
      expect(acknowledged.status, acknowledged.text).toBe(200)
      const laterPeriod = await seedAccountingPeriodFixture({
        departmentId: base.month.department.id,
        yearMonth: '2026-07',
        status: 'open',
      })
      const laterRun = await seedPayrollRunFixture({
        accountingPeriodId: laterPeriod.id,
        versionKind: 'payment',
        status: 'completed',
      })
      const laterSlip = await seedPayslipFixture({
        payrollRunId: laterRun.id,
        personId: base.month.person.id,
        contractId: base.month.contract.id,
        periodRef: '2026-07',
        gross: '300.0000',
        deductions: '0.0000',
        net: '300.0000',
      })
      const component = await operator.agent.post('/api/settlement-components').send({
        payslip_id: laterSlip.id,
        settlement_category_id: base.month.lookups.settlementCategoryIds[0]!,
        payroll_transmitted_difference_id: firstRow?.['id'],
        amount: '10.0000',
        target_period: '2026-07',
        reason: 'فرق التحويل السابق',
      })
      expect(component.status, component.text).toBe(201)
    }

    await ownerPool().query('UPDATE contract_allowance SET amount = 25 WHERE id = $1', [base.allowance.id])
    const second = await freezeSuccessorForBase(operator.agent, base, 3, '115.0000', 'g82-double-carry-second')
    const rowsResponse = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(rowsResponse.status, rowsResponse.text).toBe(200)
    const rows = (rowsResponse.body.rows as Array<Record<string, unknown>>)
      .filter((row) => row['old_settlement_id'] === base.settlement.id)
    const firstCurrent = rows.find((row) => row['new_payroll_run_id'] === first.runId)
    const secondCurrent = rows.find((row) => row['new_payroll_run_id'] === second.runId)
    expect(firstCurrent?.['status']).toBe(firstStatus)
    expect(secondCurrent).toMatchObject({
      old_net: '100.0000',
      new_net: '115.0000',
      already_carried_amount: linkedBeforeNextChange ? '10.0000' : '0.0000',
      signed_delta: expectedDelta,
      status: 'open',
    })
    if (!linkedBeforeNextChange) {
      const laterPeriod = await seedAccountingPeriodFixture({
        departmentId: base.month.department.id,
        yearMonth: '2026-07',
        status: 'open',
      })
      const laterRun = await seedPayrollRunFixture({
        accountingPeriodId: laterPeriod.id,
        versionKind: 'payment',
        status: 'completed',
      })
      const laterSlip = await seedPayslipFixture({
        payrollRunId: laterRun.id,
        personId: base.month.person.id,
        contractId: base.month.contract.id,
        periodRef: '2026-07',
        gross: '300.0000',
        deductions: '0.0000',
        net: '300.0000',
      })
      const staleLink = await operator.agent.post('/api/settlement-components').send({
        payslip_id: laterSlip.id,
        settlement_category_id: base.month.lookups.settlementCategoryIds[0]!,
        payroll_transmitted_difference_id: firstRow?.['id'],
        amount: '10.0000',
        target_period: '2026-07',
        reason: 'محاولة ربط فرق استُبدل بفرق أحدث',
      })
      expect(staleLink.status, staleLink.text).toBe(409)
      expect(staleLink.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_link_conflict' })
    }
  })

  it('compares against the latest marked frozen run when its money was transmitted', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const second = await freezeSuccessorForBase(operator.agent, base, 2, '110.0000', 'g82-transmitted-predecessor-f2')
    await ownerPool().query("UPDATE settlement SET status = 'superseded' WHERE id = $1", [base.settlement.id])
    const secondSettlement = await seedSettlementFixture({
      personId: base.month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [second.payslipId!],
      gross: '110.0000',
      deductions: '0.0000',
      net: '110.0000',
      settled: true,
    })
    const secondInstruction = await seedPaymentInstructionFixture({
      settlementId: secondSettlement.id,
      personId: base.month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'SECOND RUN' },
    })
    const secondFile = await seedPaymentFileFixture({
      channel: 'bank', scopeRef: P5_PERIOD_MAY, instructionIds: [secondInstruction.id], status: 'transmitted',
    })

    await ownerPool().query('UPDATE contract_allowance SET amount = 25 WHERE id = $1', [base.allowance.id])
    const third = await freezeSuccessorForBase(operator.agent, base, 3, '115.0000', 'g82-transmitted-predecessor-f3')
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const secondDifference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === third.runId && row['old_settlement_id'] === secondSettlement.id)
    expect(secondDifference).toMatchObject({
      old_settlement_id: secondSettlement.id,
      transmitted_file_id: secondFile.id,
      old_net: '110.0000',
      new_net: '115.0000',
      signed_delta: '5.0000',
      status: 'open',
    })
  })

  it('compares the old and new slips from the recomputed department only', async () => {
    await seedPayrollRuleLayer()
    const changed = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      classify: false,
      workedDays: [],
    })
    const otherDepartment = await seedPayrollMonthFixture({
      org: changed.org,
      personId: changed.person.id,
      departmentId: changed.org.closedDepartmentId,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '250.0000',
      classify: false,
      workedDays: [],
    })
    const changedPeriod = await seedAccountingPeriodFixture({ departmentId: changed.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const otherPeriod = await seedAccountingPeriodFixture({ departmentId: otherDepartment.department.id, yearMonth: P5_PERIOD_MAY, status: 'open' })
    const allowance = await seedContractAllowanceFixture({
      contractId: changed.contract.id,
      allowanceTypeId: changed.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '10.0000',
      validFrom: '2026-05-01',
    })
    const oldChangedRun = await seedPayrollRunFixture({ accountingPeriodId: changedPeriod.id, versionKind: 'payment', status: 'frozen' })
    const oldOtherRun = await seedPayrollRunFixture({ accountingPeriodId: otherPeriod.id, versionKind: 'payment', status: 'frozen' })
    const oldChangedSlip = await seedPayslipFixture({
      payrollRunId: oldChangedRun.id, personId: changed.person.id, contractId: changed.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '100.0000', deductions: '0.0000', net: '100.0000',
    })
    const oldOtherSlip = await seedPayslipFixture({
      payrollRunId: oldOtherRun.id, personId: changed.person.id, contractId: otherDepartment.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '200.0000', deductions: '0.0000', net: '200.0000',
    })
    const settlement = await seedSettlementFixture({
      personId: changed.person.id, periodRef: P5_PERIOD_MAY, payslipIds: [oldChangedSlip.id, oldOtherSlip.id],
      gross: '300.0000', deductions: '0.0000', net: '300.0000', settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: settlement.id, personId: changed.person.id, channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'TWO DEPARTMENTS' },
    })
    await seedPaymentFileFixture({ channel: 'bank', scopeRef: P5_PERIOD_MAY, instructionIds: [instruction.id], status: 'transmitted' })
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [allowance.id])

    const successor = await seedPayrollRunFixture({ accountingPeriodId: changedPeriod.id, versionKind: 'payment', sequence: 2, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: changed.person.id, contractId: changed.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '110.0000', deductions: '0.0000', net: '110.0000',
    })
    const operator = await app.asStaff()
    const frozen = await operator.agent.post(`/api/payroll/runs/${successor.id}/freeze`)
      .set('Idempotency-Key', 'g82-like-subject-freeze')
      .send({ reason: FREEZE_REASON })
    expect(frozen.status, frozen.text).toBe(201)
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.id)
    expect(difference).toMatchObject({ old_net: '100.0000', new_net: '110.0000', signed_delta: '10.0000' })
  })

  it('uses the two-decimal amount actually sent when deciding whether a difference blocks', async () => {
    const base = await seedTransmittedBase('100.0040')
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 10.005 WHERE id = $1', [base.allowance.id])
    const successor = await freezeSuccessorForBase(operator.agent, base, 2, '100.0090', 'g82-subcent')
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.runId)
    expect(difference).toMatchObject({
      old_net: '100.0000',
      new_net: '100.0090',
      signed_delta: '0.0000',
      status: 'acknowledged',
    })
  })

  it('records a transmitted person with no successor slip as an open negative difference', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const successor = await freezeSuccessorForBase(operator.agent, base, 2, null, 'g82-no-successor-slip')
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.runId)
    expect(difference).toMatchObject({
      person_id: base.month.person.id,
      new_payslip_ids: [],
      new_net: '0.0000',
      signed_delta: '-100.0000',
      status: 'open',
    })
  })

  it('finds a marked frozen predecessor across an intervening computed run and gates close until acknowledgement', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const intervening = await seedPayrollRunFixture({
      accountingPeriodId: base.period.id,
      versionKind: 'payment',
      sequence: 2,
      status: 'completed',
    })
    const successor = await freezeSuccessorForBase(operator.agent, base, 3, '110.0000', 'g82-intervening-run')

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const differences = (listed.body.rows as Array<Record<string, unknown>>)
      .filter((row) => row['new_payroll_run_id'] === successor.runId)
    // Independent oracle: the transmitted F1 amount was 100.00 and R3's subject net is
    // 110.00, so exactly 10.00 remains open for acknowledgement.
    expect(differences).toHaveLength(1)
    expect(differences[0]).toMatchObject({
      old_settlement_id: base.settlement.id,
      old_net: '100.0000',
      new_net: '110.0000',
      signed_delta: '10.0000',
      status: 'open',
    })

    await ownerPool().query('SELECT payroll_create_transmitted_differences_for_run($1)', [successor.runId])
    await ownerPool().query('SELECT payroll_create_transmitted_differences_for_run($1)', [successor.runId])
    const idempotentRows = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM payroll_transmitted_difference WHERE new_payroll_run_id = $1',
      [successor.runId],
    )
    expect(idempotentRows.rows[0]?.count).toBe('1')

    const readiness = await operator.agent.get(`/api/payroll/periods/${base.period.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({
      state: 'transmitted_difference_pending',
      ready: false,
      open_transmitted_difference_count: 1,
    })
    const blockedClose = await operator.agent.post(`/api/payroll/periods/${base.period.id}/propose-close`).send({})
    expect(blockedClose.status, blockedClose.text).toBe(409)
    expect(blockedClose.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_INTERVENING_ACK' })
    const acknowledged = await operator.agent.post(`/api/payroll/transmitted-differences/${differences[0]?.['id']}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار فرق التحويل ومعالجته لاحقاً كفروقات' })
    expect(acknowledged.status, acknowledged.text).toBe(200)

    // Seed the successor's already settled instruction/file so this close assertion isolates
    // the acknowledgement gate. The corresponding P-12/P-10 refusal paths are covered above.
    await ownerPool().query("UPDATE settlement SET status = 'superseded' WHERE id = $1", [base.settlement.id])
    const settlement = await seedSettlementFixture({
      personId: base.month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [successor.payslipId!],
      gross: '110.0000',
      deductions: '0.0000',
      net: '110.0000',
      settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: base.month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'INTERVENING RUN' },
    })
    await seedPaymentFileFixture({
      channel: 'bank', scopeRef: P5_PERIOD_MAY, instructionIds: [instruction.id], status: 'generated',
    })

    const ready = await operator.agent.get(`/api/payroll/periods/${base.period.id}/close-blockers`)
    expect(ready.body.workflow).toMatchObject({ state: 'ready', ready: true, open_transmitted_difference_count: 0 })
    const proposed = await operator.agent.post(`/api/payroll/periods/${base.period.id}/propose-close`).send({})
    expect(proposed.status, proposed.text).toBe(200)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/payroll/periods/${base.period.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)
    const interveningState = await ownerPool().query<{ status: string }>(
      'SELECT status FROM payroll_run WHERE id = $1', [intervening.id],
    )
    expect(interveningState.rows).toEqual([{ status: 'completed' }])
  })

  it('ignores a failed intervening sequence when finding the marked frozen predecessor', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    await seedPayrollRunFixture({
      accountingPeriodId: base.period.id,
      versionKind: 'payment',
      sequence: 2,
      status: 'failed',
    })
    const successor = await freezeSuccessorForBase(operator.agent, base, 3, '110.0000', 'g82-failed-intervening-run')
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.runId)
    expect(difference).toMatchObject({ old_net: '100.0000', new_net: '110.0000', signed_delta: '10.0000', status: 'open' })
  })

  it('blocks P-12 and P-10 actions while a transmitted difference is open', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const successor = await freezeSuccessorForBase(operator.agent, base, 2, '110.0000', 'g82-open-diff-guards')
    await ownerPool().query("UPDATE settlement SET status = 'superseded' WHERE id = $1", [base.settlement.id])
    const settlement = await seedSettlementFixture({
      personId: base.month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [successor.payslipId!],
      gross: '110.0000',
      deductions: '0.0000',
      net: '110.0000',
      settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: base.month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'OPEN DIFFERENCE' },
    })

    const assembled = await operator.agent.post('/api/settlements')
      .send({ person_id: base.month.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(409)
    expect(assembled.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })
    const settled = await operator.agent.post(`/api/settlements/${settlement.id}/settle`).send({})
    expect(settled.status, settled.text).toBe(409)
    expect(settled.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })

    const generated = await operator.agent.post('/api/payments/files')
      .send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(generated.status, generated.text).toBe(409)
    expect(generated.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })
    const seededFile = await seedPaymentFileFixture({
      channel: 'bank', scopeRef: P5_PERIOD_MAY, instructionIds: [instruction.id], status: 'generated',
    })
    const transmitted = await operator.agent.post(`/api/payments/files/${seededFile.id}/transmit`).send({})
    expect(transmitted.status, transmitted.text).toBe(409)
    expect(transmitted.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })
  })

  it('lets another person complete P-10 while one person has a difference, then closes after that difference is acknowledged', async () => {
    const base = await seedTransmittedBase()
    const other = await seedPayrollMonthFixture({
      org: base.month.org,
      departmentId: base.month.department.id,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      classify: false,
      workedDays: [],
    })
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])

    const successor = await seedPayrollRunFixture({
      accountingPeriodId: base.period.id,
      versionKind: 'payment',
      sequence: 2,
      status: 'completed',
    })
    const changedSlip = await seedPayslipFixture({
      payrollRunId: successor.id,
      personId: base.month.person.id,
      contractId: base.month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '110.0000',
      deductions: '0.0000',
      net: '110.0000',
    })
    const otherSlip = await seedPayslipFixture({
      payrollRunId: successor.id,
      personId: other.person.id,
      contractId: other.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '300.0000',
      deductions: '0.0000',
      net: '300.0000',
    })
    const frozen = await operator.agent.post(`/api/payroll/runs/${successor.id}/freeze`)
      .set('Idempotency-Key', 'g82-person-scoped-file-guard-freeze')
      .send({ reason: FREEZE_REASON })
    expect(frozen.status, frozen.text).toBe(201)

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.id)
    // Independent oracle: B's transmitted 100.00 is now 110.00, so B alone has +10.00 open.
    expect(difference).toMatchObject({
      person_id: base.month.person.id,
      old_net: '100.0000',
      new_net: '110.0000',
      signed_delta: '10.0000',
      status: 'open',
    })

    const bankId = other.lookups.bankIds[0]
    if (!bankId) throw new Error('second payroll month returned no bank id for P-10')
    await seedDisbursementFixture({ personId: other.person.id, bankId })
    const assembled = await operator.agent.post('/api/settlements')
      .set('Idempotency-Key', 'g82-person-scoped-file-settlement')
      .send({ person_id: other.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(201)
    const settlementId = (assembled.body as { settlement: { id: string } }).settlement.id
    const settled = await operator.agent.post(`/api/settlements/${settlementId}/settle`)
      .set('Idempotency-Key', 'g82-person-scoped-file-settle')
    expect(settled.status, settled.text).toBe(201)

    const generated = await operator.agent.post('/api/payments/files')
      .set('Idempotency-Key', 'g82-person-scoped-file-generate')
      .send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(generated.status, generated.text).toBe(201)
    const fileId = (generated.body as { id: string }).id
    const transmitted = await operator.agent.post(`/api/payments/files/${fileId}/transmit`)
      .set('Idempotency-Key', 'g82-person-scoped-file-transmit')
      .send({})
    expect(transmitted.status, transmitted.text).toBe(201)

    const closeBlockersPath = `/api/payroll/periods/${base.period.id}/close-blockers`
    const pending = await operator.agent.get(closeBlockersPath)
    expect(pending.status, pending.text).toBe(200)
    expect(pending.body.workflow).toMatchObject({
      state: 'transmitted_difference_pending',
      ready: false,
      open_transmitted_difference_count: 1,
    })
    const refused = await operator.agent.post(`/api/payroll/periods/${base.period.id}/propose-close`).send({})
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_PERSON_SCOPE_ACK' })
    const acknowledged = await operator.agent
      .post(`/api/payroll/transmitted-differences/${difference?.['id']}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار فرق الشخص بعد بقاء تحويله السابق نهائياً' })
    expect(acknowledged.status, acknowledged.text).toBe(200)

    const ready = await operator.agent.get(closeBlockersPath)
    expect(ready.status, ready.text).toBe(200)
    expect(ready.body.workflow).toMatchObject({ state: 'ready', ready: true, open_transmitted_difference_count: 0 })

    const proposer = await app.asStaff()
    const checker = await app.asStaff()
    const proposed = await proposer.agent.post(`/api/payroll/periods/${base.period.id}/propose-close`).send({})
    expect(proposed.status, proposed.text).toBe(200)
    const approved = await checker.agent.post(`/api/payroll/periods/${base.period.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)

    const periodState = await ownerPool().query<{ status: string }>(
      'SELECT status FROM accounting_period WHERE id = $1',
      [base.period.id],
    )
    expect(periodState.rows).toEqual([{ status: 'closed' }])
    expect(otherSlip.id).toBeTruthy()
    expect(changedSlip.id).toBeTruthy()
  })

  it('keeps an acknowledged difference link on each carried component version without duplicating the P-11 row', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const maySuccessor = await freezeSuccessorForBase(operator.agent, base, 2, '110.0000', 'g82-linked-carry-may')
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === maySuccessor.runId)
    expect(difference).toMatchObject({ signed_delta: '10.0000', status: 'open' })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_LINKED_CARRY_ACK' })
    const acknowledged = await operator.agent
      .post(`/api/payroll/transmitted-differences/${difference?.['id']}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار الفرق تمهيداً لترحيله إلى فترة لاحقة' })
    expect(acknowledged.status, acknowledged.text).toBe(200)

    const laterPeriod = await seedAccountingPeriodFixture({
      departmentId: base.month.department.id,
      yearMonth: '2026-07',
      status: 'open',
    })
    await ownerPool().query(
      "UPDATE contract_allowance SET valid_to = '2026-05-31' WHERE id = $1",
      [base.allowance.id],
    )
    await ownerPool().query('UPDATE person SET ss_enrolled = false WHERE id = $1', [base.month.person.id])
    const laterMonth = await seedPayrollMonthFixture({
      org: base.month.org,
      contractId: base.month.contract.id,
      period: '2026-07',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      ssEnrolled: false,
      classify: false,
      workedDays: [],
    })
    await completeDepartmentDaysFixture({ departmentId: base.month.department.id, yearMonth: '2026-07' })
    const service = createPayrollRunService()
    const source = await service.start({ accounting_period_id: laterPeriod.id, version_kind: 'payment' }, LINK_CARRY_CTX)
    const { rows: [sourceSlip] } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip
        WHERE payroll_run_id = $1 AND person_id = $2
          AND employment_contract_id = $3 AND period_ref = '2026-07'`,
      [source.run_id, base.month.person.id, laterMonth.contract.id],
    )
    if (!sourceSlip) throw new Error('the July payment run did not produce its linked-component payslip')
    const positiveCategory = laterMonth.lookups.settlementCategoryIds[0]
    if (!positiveCategory) throw new Error('July fixture returned no positive settlement category id')
    const component = await createApprovedComponent({
      payslip_id: sourceSlip.id,
      settlement_category_id: positiveCategory,
      payroll_transmitted_difference_id: difference?.['id'] as string,
      amount: '10.0000',
      target_period: '2026-07',
      reason: 'ترحيل فرق التحويل المعتمد إلى راتب لاحق',
    }, LINK_CARRY_CTX)
    const frozen = await operator.agent.post(`/api/payroll/runs/${source.run_id}/freeze`)
      .set('Idempotency-Key', 'g82-linked-carry-july-source')
      .send({ reason: FREEZE_REASON })
    expect(frozen.status, frozen.text).toBe(201)

    await seedContractAllowanceFixture({
      contractId: laterMonth.contract.id,
      allowanceTypeId: laterMonth.lookups.allowanceTypeIds[0]!,
      scope: 'personal',
      amount: '5.0000',
      validFrom: '2026-07-01',
    })
    const second = await service.start({ accounting_period_id: laterPeriod.id, version_kind: 'payment' }, LINK_CARRY_CTX)
    const third = await service.start({ accounting_period_id: laterPeriod.id, version_kind: 'payment' }, LINK_CARRY_CTX)
    const { rows: carried } = await ownerPool().query<{
      sequence: number
      exact_amount: string
      adjustment_status: string
      adjustment_id: string | null
      settlement_category_id: string
      trace_id: string | null
      payroll_transmitted_difference_id: string | null
    }>(
      `SELECT r.sequence, l.exact_amount::numeric(30, 4)::text AS exact_amount,
              l.adjustment_status, l.adjustment_id, l.settlement_category_id, l.trace_id,
              l.payroll_transmitted_difference_id
         FROM payroll_run r
         JOIN payslip p ON p.payroll_run_id = r.id
         JOIN payslip_line l ON l.payslip_id = p.id AND l.line_type = 'settlement_component'
        WHERE r.id = ANY($1::text[]) AND p.person_id = $2
          AND p.employment_contract_id = $3 AND p.period_ref = '2026-07'
        ORDER BY r.sequence`,
      [[second.run_id, third.run_id], base.month.person.id, laterMonth.contract.id],
    )
    // Independent oracle: the acknowledged difference is +10.0000, so each successor
    // carries one +10.0000 P-7 line with the same adjustment, category, trace and link.
    expect(carried).toEqual([
      {
        sequence: 2,
        exact_amount: '10.0000',
        adjustment_status: 'approved',
        adjustment_id: expect.any(String),
        settlement_category_id: positiveCategory,
        trace_id: expect.any(String),
        payroll_transmitted_difference_id: difference?.['id'],
      },
      {
        sequence: 3,
        exact_amount: '10.0000',
        adjustment_status: 'approved',
        adjustment_id: expect.any(String),
        settlement_category_id: positiveCategory,
        trace_id: expect.any(String),
        payroll_transmitted_difference_id: difference?.['id'],
      },
    ])
    expect(carried[0]?.adjustment_id).toBe(component.id)
    expect(carried[1]?.adjustment_id).toBe(component.id)

    const listedAfterCarry = await operator.agent.get('/api/payroll/transmitted-differences')
    const linkedRows = (listedAfterCarry.body.rows as Array<Record<string, unknown>>)
      .filter((row) => row['id'] === difference?.['id'])
    expect(linkedRows).toHaveLength(1)
    expect(linkedRows[0]).toMatchObject({ carry_status: 'linked' })
  })

  it('does not create transmitted-difference rows from close-blocker reads', async () => {
    const base = await seedTransmittedBase()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const successor = await seedPayrollRunFixture({
      accountingPeriodId: base.period.id, versionKind: 'payment', sequence: 2, status: 'frozen',
    })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: base.month.person.id, contractId: base.month.contract.id,
      periodRef: P5_PERIOD_MAY, gross: '110.0000', deductions: '0.0000', net: '110.0000',
    })
    const before = await ownerPool().query(
      'SELECT id FROM payroll_transmitted_difference WHERE new_payroll_run_id = $1', [successor.id],
    )
    expect(before.rows).toEqual([])
    const operator = await app.asStaff()
    const response = await operator.agent.get(`/api/payroll/periods/${base.period.id}/close-blockers`)
    expect(response.status, response.text).toBe(200)
    const after = await ownerPool().query(
      'SELECT id FROM payroll_transmitted_difference WHERE new_payroll_run_id = $1', [successor.id],
    )
    expect(after.rows).toEqual([])
  })

  it('scopes difference reads and acknowledgements to the actor department', async () => {
    const inScope = await seedTransmittedBase()
    const outOfScope = await seedTransmittedBase('100.0000', {
      org: inScope.month.org,
      departmentId: inScope.month.org.closedDepartmentId,
    })
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [inScope.allowance.id])
    const inScopeRun = await freezeSuccessorForBase(operator.agent, inScope, 2, '110.0000', 'g82-scope-in')
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [outOfScope.allowance.id])
    const outOfScopeRun = await freezeSuccessorForBase(operator.agent, outOfScope, 2, '110.0000', 'g82-scope-out')
    const outOfScopeRow = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payroll_transmitted_difference WHERE new_payroll_run_id = $1', [outOfScopeRun.runId],
    )
    const { rows: users } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account WHERE id = $1', [operator.userAccountId],
    )
    expect(users).toHaveLength(1)
    await ownerPool().query('DELETE FROM data_scope WHERE user_account_id = $1', [operator.userAccountId])
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ('G82-SCOPE-ENTITY', $1, 'legal_entity', $2, 'seed', DATE '2020-01-01'),
              ('G82-SCOPE-DEPT', $1, 'department', $3, 'seed', DATE '2020-01-01'),
              ('G82-SCOPE-SITE', $1, 'site', $4, 'seed', DATE '2020-01-01')`,
      [operator.userAccountId, inScope.month.org.legalEntityId, inScope.month.department.id, inScope.month.org.siteId],
    )

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const rows = listed.body.rows as Array<Record<string, unknown>>
    expect(rows.map((row) => row['new_payroll_run_id'])).toContain(inScopeRun.runId)
    expect(rows.map((row) => row['new_payroll_run_id'])).not.toContain(outOfScopeRun.runId)
    expect(outOfScopeRow.rows[0]).toBeTruthy()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_SCOPE_ACK' })
    const denied = await operator.agent.post(`/api/payroll/transmitted-differences/${outOfScopeRow.rows[0]!.id}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار الفرق المرحل' })
    expect(denied.status, denied.text).toBe(404)
  })

  it('turns a concurrent second link into a conflict instead of a database error', async () => {
    const base = await seedTransmittedBase()
    const operator = await app.asStaff()
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [base.allowance.id])
    const successor = await freezeSuccessorForBase(operator.agent, base, 2, '110.0000', 'g82-double-link')
    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.runId)
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G82_LINK_ACK' })
    const acknowledged = await operator.agent
      .post(`/api/payroll/transmitted-differences/${difference?.['id']}/acknowledge`)
      .send({ reason_code_id: reasonCodeId, note: 'إقرار فرق التحويل' })
    expect(acknowledged.status, acknowledged.text).toBe(200)
    const july = await seedAccountingPeriodFixture({ departmentId: base.month.department.id, yearMonth: '2026-07', status: 'open' })
    const august = await seedAccountingPeriodFixture({ departmentId: base.month.department.id, yearMonth: '2026-08', status: 'open' })
    const julyRun = await seedPayrollRunFixture({ accountingPeriodId: july.id, versionKind: 'payment', status: 'completed' })
    const augustRun = await seedPayrollRunFixture({ accountingPeriodId: august.id, versionKind: 'payment', status: 'completed' })
    const julySlip = await seedPayslipFixture({
      payrollRunId: julyRun.id, personId: base.month.person.id, contractId: base.month.contract.id,
      periodRef: '2026-07', gross: '300.0000', deductions: '0.0000', net: '300.0000',
    })
    const augustSlip = await seedPayslipFixture({
      payrollRunId: augustRun.id, personId: base.month.person.id, contractId: base.month.contract.id,
      periodRef: '2026-08', gross: '300.0000', deductions: '0.0000', net: '300.0000',
    })
    const request = (payslipId: string, targetPeriod: string) => operator.agent.post('/api/settlement-components').send({
      payslip_id: payslipId,
      settlement_category_id: base.month.lookups.settlementCategoryIds[0]!,
      payroll_transmitted_difference_id: difference?.['id'],
      amount: '10.0000',
      target_period: targetPeriod,
      reason: 'فرق التحويل السابق',
    })
    const responses = await Promise.all([request(julySlip.id, '2026-07'), request(augustSlip.id, '2026-08')])
    expect(responses.map((response) => response.status).toSorted()).toEqual([201, 409])
  })

  it('tracks an open transmitted difference by free-date cycle half and blocks cycle assembly', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      classify: false,
      workedDays: [],
    })
    const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status: 'open' })
    const june = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'open' })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-20',
      periodEnd: '2026-06-10',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '10.0000',
      validFrom: '2026-05-20',
      validTo: '2026-05-31',
    })
    const oldRun = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'frozen' })
    const oldMaySlip = await seedPayslipFixture({
      payrollRunId: oldRun.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '100.0000', deductions: '0.0000', net: '100.0000',
    })
    const oldJuneSlip = await seedPayslipFixture({
      payrollRunId: oldRun.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-06', gross: '200.0000', deductions: '0.0000', net: '200.0000',
    })
    const settlement = await seedSettlementFixture({
      payCycleId: cycle.id,
      personId: month.person.id,
      periodRef: '2026-06',
      payslipIds: [oldMaySlip.id, oldJuneSlip.id],
      gross: '300.0000',
      deductions: '0.0000',
      net: '300.0000',
      settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: IBAN, account_name: 'CYCLE WORKER' },
    })
    await seedPaymentFileFixture({ channel: 'bank', scopeRef: '2026-06', instructionIds: [instruction.id], status: 'transmitted' })
    await ownerPool().query('UPDATE contract_allowance SET amount = 20 WHERE id = $1', [allowance.id])

    await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', sequence: 2, status: 'completed' })
    const successor = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', sequence: 3, status: 'completed' })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '110.0000', deductions: '0.0000', net: '110.0000',
    })
    await seedPayslipFixture({
      payrollRunId: successor.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-06', gross: '200.0000', deductions: '0.0000', net: '200.0000',
    })
    const operator = await app.asStaff()
    const cycleFrozen = await operator.agent.post(`/api/payroll/runs/${successor.id}/freeze`)
      .set('Idempotency-Key', 'g82-cycle-transmitted-freeze')
      .send({ reason: FREEZE_REASON })
    expect(cycleFrozen.status, cycleFrozen.text).toBe(201)

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === successor.id)
    expect(difference).toMatchObject({ period_ref: '2026-05', old_net: '100.0000', new_net: '110.0000', signed_delta: '10.0000' })

    const monthlyRunMay = await seedPayrollRunFixture({ accountingPeriodId: may.id, versionKind: 'payment', status: 'frozen' })
    await seedPayrollRunFixture({ accountingPeriodId: june.id, versionKind: 'payment', status: 'frozen' })
    const mayReadiness = await operator.agent.get(`/api/payroll/periods/${may.id}/close-blockers`)
    expect(mayReadiness.status, mayReadiness.text).toBe(200)
    expect(mayReadiness.body.workflow).toMatchObject({ state: 'transmitted_difference_pending', ready: false })
    const juneReadiness = await operator.agent.get(`/api/payroll/periods/${june.id}/close-blockers`)
    expect(juneReadiness.status, juneReadiness.text).toBe(200)
    expect(juneReadiness.body.workflow).not.toMatchObject({ state: 'transmitted_difference_pending' })
    expect(monthlyRunMay.id).toBeTruthy()

    const assembly = await operator.agent.post('/api/settlements').send({ pay_cycle_id: cycle.id, person_id: month.person.id })
    expect(assembly.status, assembly.text).toBe(409)
    expect(assembly.body.details).toMatchObject({ reason: 'payroll_transmitted_difference_acknowledgement_required' })
  })
})
