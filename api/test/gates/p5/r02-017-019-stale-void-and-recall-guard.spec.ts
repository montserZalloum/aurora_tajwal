import { describe, expect, it } from 'vitest'
import {
  createPaymentFileService,
  createPaymentInstructionService,
  createSettlementService,
} from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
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
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * E2E-R02-017 / 018 / 019 — QA Run 02 retest (29 Sep) defects in the P-10 file lifecycle.
 *
 * 017: voiding a STALE generated file answered 500 (P5003): void cleared `payment_file_id`
 *      on an instruction whose amount no longer equalled `settlement.net_payable`.
 * 019: "money already sent is never refreshed" tested `payment_file.status IN
 *      ('transmitted','recalled')` through `payment_file_id`, but recall clears that id.
 * 018: a zero-net instruction was filed; recalling that file inserted a 0.00 suspense row
 *      (`suspense_balance_amount_check`, amount > 0) and answered 500.
 */
const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-r02-017-019',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-r02-017-019',
}
const IBAN = 'JO94CBJO0010000000000131000302'
const BANK = { bank_id: 'GATE-BANK', iban: IBAN, account_name: 'WORKER' }

async function fileScenario(net: string, placeholder: string) {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: net,
    classify: false,
    workedDays: [],
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: P5_PERIOD_MAY,
    status: 'open',
  })
  const { id: settlementId } = await seedSettlementFixture({
    personId: month.person.id,
    periodRef: P5_PERIOD_MAY,
    payslipIds: [placeholder],
    gross: net,
    deductions: '0.0000',
    net,
    settled: true,
  })
  const { id: instructionId } = await seedPaymentInstructionFixture({
    settlementId,
    personId: month.person.id,
    channel: 'bank',
    channelData: BANK,
    status: 'normal',
  })
  return { month, period, settlementId, instructionId }
}

async function newerRun(s: Awaited<ReturnType<typeof fileScenario>>, net: string) {
  const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: s.period.id, sequence: 1, status: 'completed' })
  await seedPayslipFixture({
    payrollRunId: run.id,
    personId: s.month.person.id,
    contractId: s.month.contract.id,
    periodRef: P5_PERIOD_MAY,
    gross: net,
    deductions: '0.0000',
    net,
  })
  await freezePaymentRunForTest(run.id, CTX)
  await createSettlementService().assemble({ period: P5_PERIOD_MAY, person_id: s.month.person.id }, CTX)
}

async function row(instructionId: string) {
  const { rows } = await ownerPool().query<{ amount: string; payment_file_id: string | null; net_payable: string }>(
    `SELECT pi.amount::text AS amount, pi.payment_file_id, s.net_payable::text AS net_payable
       FROM payment_instruction pi JOIN settlement s ON s.id = pi.settlement_id WHERE pi.id = $1`,
    [instructionId],
  )
  return rows[0]!
}

describe('E2E-R02-017 — a stale generated file can be voided', () => {
  it('void frees the stale instruction and re-syncs it to the settlement; regenerate files the latest net', async () => {
    const s = await fileScenario('500.0000', 'R02-017-SLIP')
    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    await newerRun(s, '540.0000')
    const stale = await row(s.instructionId)
    expect(stale.amount).toBe('500.00')
    expect(stale.net_payable).toBe('540.00')

    const reason = await seedReasonCode({ domain: 'payroll', code: 'VOID17' })
    const voided = await files.void(file.id, { reason_code_id: reason }, CTX)
    expect(voided.file.status).toBe('voided')

    const after = await row(s.instructionId)
    expect(after.payment_file_id).toBeNull()
    expect(after.amount, 'the freed instruction follows the settlement').toBe('540.00')

    const regenerated = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    expect(regenerated.instruction_count).toBe(1)
    expect(regenerated.total).toBe('540.00')
  })
})

describe('E2E-R02-019 — money already sent is never refreshed', () => {
  it('a RECALLED file (payment_file_id cleared, suspense open) keeps the settlement at the sent figure', async () => {
    const s = await fileScenario('500.0000', 'R02-019-SLIP')
    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    await files.transmit(file.id, CTX)
    const reason = await seedReasonCode({ domain: 'payroll', code: 'RECALL19' })
    await files.recall(file.id, { reason_code_id: reason }, CTX)

    await newerRun(s, '540.0000')

    const after = await row(s.instructionId)
    expect(after.net_payable, 'settlement keeps the recalled figure').toBe('500.00')
    expect(after.amount).toBe('500.00')
    const { rows } = await ownerPool().query<{ amount: string }>(
      `SELECT amount::text AS amount FROM suspense_balance WHERE source = 'recall' AND source_ref = $1`,
      [file.id],
    )
    expect(rows.map((r) => r.amount)).toEqual(['500.00'])
  })

  // PD-590 ruling (29 Sep): a plain HOLD sent nothing, so it is NOT protected — the held
  // settlement tracks the payslip (release pays the corrected net), and the hold's open
  // suspense balance follows it so P-10 never shows a parked figure release will not pay.
  it('a plain HOLD (no money sent) refreshes, stays موقف, and its open suspense balance follows', async () => {
    const s = await fileScenario('500.0000', 'R02-019-HOLD')
    const reason = await seedReasonCode({ domain: 'payroll', code: 'HOLD19' })
    await createPaymentInstructionService().hold(s.instructionId, { reason_code_id: reason }, CTX)

    await newerRun(s, '540.0000')

    const after = await row(s.instructionId)
    expect(after.net_payable, 'a held settlement follows the newer run').toBe('540.00')
    expect(after.amount).toBe('540.00')
    const { rows } = await ownerPool().query<{ status: string; amount: string; cleared_at: string | null }>(
      `SELECT pi.status, sb.amount::text AS amount, sb.cleared_at::text AS cleared_at
         FROM payment_instruction pi JOIN suspense_balance sb ON sb.id = pi.suspense_balance_id
        WHERE pi.id = $1 AND sb.source = 'hold'`,
      [s.instructionId],
    )
    expect(rows).toEqual([{ status: 'موقف', amount: '540.00', cleared_at: null }])
  })
})

describe('E2E-R02-018 — zero-net instructions are never filed', () => {
  async function zeroInstruction(n: number, channelData = BANK) {
    const person = await seedPersonFixture({ n })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [`R02-018-${n}`],
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      settled: true,
    })
    const { id } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData,
      status: 'normal',
    })
    return id
  }

  it('a scope holding only zero-net is refused like an empty one', async () => {
    await zeroInstruction(9301)
    await expect(
      createPaymentFileService().generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('a mixed scope files only the positive instruction, and recall then succeeds', async () => {
    const zeroId = await zeroInstruction(9302)
    const s = await fileScenario('500.0000', 'R02-018-POS')
    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    expect(file.instruction_count).toBe(1)
    expect(file.total).toBe('500.00')
    expect((await row(zeroId)).payment_file_id).toBeNull()
    await files.transmit(file.id, CTX)
    const reason = await seedReasonCode({ domain: 'payroll', code: 'RECALL18' })
    await expect(files.recall(file.id, { reason_code_id: reason }, CTX)).resolves.toBeTruthy()
    expect((await row(s.instructionId)).payment_file_id).toBeNull()
  })

  it('recall of a legacy file that already holds a zero row does not violate the suspense check', async () => {
    const zeroId = await zeroInstruction(9303)
    const s = await fileScenario('500.0000', 'R02-018-LEG')
    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    // A file generated before the fix: the zero row is inside it.
    await ownerPool().query(`UPDATE payment_instruction SET payment_file_id = $1 WHERE id = $2`, [file.id, zeroId])
    await files.transmit(file.id, CTX)
    const reason = await seedReasonCode({ domain: 'payroll', code: 'RECALL18B' })
    await expect(files.recall(file.id, { reason_code_id: reason }, CTX)).resolves.toBeTruthy()
    expect((await row(zeroId)).payment_file_id).toBeNull()
    expect((await row(s.instructionId)).payment_file_id).toBeNull()
  })
})
