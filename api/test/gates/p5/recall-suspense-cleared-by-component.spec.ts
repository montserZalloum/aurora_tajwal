import {
  Money,
  heldPaymentsResponseSchema,
  settlementComponentsListResponseSchema,
  type ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedLookupsFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPaymentFileFixture,
  seedPaymentInstructionFixture,
  seedPayslipFixture,
  seedSettlementFixture,
  seedSuspenseBalanceFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `P5-FIX-02(b)` — runbook 4 §4's known gap: the فروقات path never cleared the suspense.
 *
 * Sources, line by line:
 *   · PD-379 — a recall marks the file, moves the instructions to «موقف» with a
 *     `suspense_balance` row, and writes NO component; the money resurfaces as فروقات
 *     «through that visible suspense balance», and the فروقات line is a HUMAN P-7 action.
 *   · spec.md:329/591 (§1.7/§2.16) — «the money resurfaces as فروقات».
 *   · 0510:259-267 — `cleared_at`/`cleared_by`/`cleared_to_ref` are the clearing columns;
 *     `cleared_at` and `cleared_by` move together (`suspense_balance_cleared_pair`).
 *   · runbook 4 §4 — «أما `POST /settlement-components` … ولا يلمس `suspense_balance`» was
 *     the gap; this spec pins the fixed behaviour.
 *   · CONVENTIONS §4 — a cleared / wrong-person balance is 409 with a code; a foreign one
 *     is 404, never 403.
 *
 * The arithmetic: the recalled instruction's amount is its settlement's `net_payable`,
 * 568.33; the suspense row is 568.33; the فروقات line carries the SAME balance string —
 * no new truncation (INV-6), compared as exact decimals, never as a float.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before this fix the component route did not accept
 *   `suspense_balance_id` (Zod 422) and the balance stayed open; the spec asserts the
 *   cleared columns and the held list, which the old code could not produce.
 * - **Reaches the writer.** The transmitted file, the normal instruction and the
 *   settlement are the SUBJECT (`seedPaymentFileFixture` is permitted for recall specs);
 *   the موقف flip, the suspense row, its clearing and the component line are the
 *   services' OUTCOME.
 * - **Golden not from the SUT.** 568.33 is requirements.md:577 (case I3); PD-379 is the
 *   «recall writes no component» rule; 0510:259-267 are the clearing columns.
 * - **Negative control is reachable.** A second POST naming the now-cleared balance is a
 *   real request that must be refused 409, and a balance belonging to another person is
 *   refused 409 (CONVENTIONS §4).
 * - **Pins sourced.** PD-379; spec.md:329,591; 0510:259-267; requirements.md:577;
 *   runbook 4 §4; CONVENTIONS §4.
 * - **Tenancy probe.** `POST /api/settlement-components` as `asStaffOf(second.id)`
 *   against the first entity's payslip/balance is 404 `NotFoundException`.
 */

const CTX: WriteContext = {
  actorId: 'p5-recall-clear',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-recall-clear',
}

describe('p5 gate · recall → فروقات clears the suspense balance', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  it('a component naming the recall balance clears it to the new line; the held list drops it and the amount is the balance string', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '568.3300',
      classify: false,
      workedDays: [],
    })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const positiveCategory = lookups.settlementCategoryIds[0]
    if (positiveCategory === undefined) {
      throw new Error('seedLookupsFixture returned no settlement category ids')
    }

    const settlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['RECALL-CLEAR-SLIP'],
      gross: '568.3300',
      deductions: '0.0000',
      net: '568.3300',
      settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: month.person.id,
      channel: 'bank',
      channelData: {
        bank_id: 'RECALL-CLEAR-BANK',
        iban: 'JO94CBJO0010000000000131000302',
        account_name: 'WORKER',
      },
      status: 'normal',
    })
    const file = await seedPaymentFileFixture({
      channel: 'bank',
      scopeRef: P5_PERIOD_MAY,
      instructionIds: [instruction.id],
      status: 'generated',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'RECALL-CLEAR' })

    // transmit → recall (spec §2.16): the file is marked, the instruction moves to موقف
    // with an OPEN suspense row, and NO component is written (PD-379).
    const transmitted = await createPaymentFileService().transmit(file.id, CTX)
    expect(transmitted.file.status, 'the file is transmitted before a recall (runbook 4)').toBe('transmitted')
    const recalled = await createPaymentFileService().recall(file.id, { reason_code_id: reasonCodeId }, CTX)
    expect(recalled.file.status, 'the file is marked recalled (spec.md:327)').toBe('recalled')

    const { rows: balances } = await ownerPool().query<{ id: string; amount: string; cleared_at: Date | null }>(
      `SELECT id, amount::text AS amount, cleared_at FROM suspense_balance WHERE source = 'recall'`,
    )
    const balance = balances[0]
    if (!balance) throw new Error('the recall opened no suspense_balance row')
    expect(balance.cleared_at, 'the recall leaves the balance OPEN for a human to decide').toBeNull()
    const balanceAmount = balance.amount

    // A payslip the فروقات line is written on — the person's next-period slip, under an
    // OPEN period so `assertPeriodOpen` lets the line through.
    const targetPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const workingRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: targetPeriod.id,
    })
    const slip = await seedPayslipFixture({
      payrollRunId: workingRun.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      lines: [],
    })

    const { agent } = await app.asStaff()

    // The held list before the clearing: the موقف instruction is listed with an open balance.
    const heldBefore = await agent.get('/api/payments/held?channel=bank')
    expect(heldBefore.status, heldBefore.text).toBe(200)
    const beforeEnvelope = heldPaymentsResponseSchema.parse(heldBefore.body)
    expect(beforeEnvelope.total_row_count, 'the open balance is visible on P-10').toBe(1)
    expect(beforeEnvelope.rows[0]?.suspense_balance?.id).toBe(balance.id)
    expect(beforeEnvelope.rows[0]?.instruction.person_name_ar).toBe(month.person.nameAr)
    expect(beforeEnvelope.rows[0]?.suspense_balance?.person_name_ar).toBe(month.person.nameAr)

    // The human P-7 action: a signed, categorised فروقات line naming the balance (PD-379).
    const created = await agent
      .post('/api/settlement-components')
      .set('Idempotency-Key', 'p5-recall-clear-1')
      .send({
        payslip_id: slip.id,
        settlement_category_id: positiveCategory,
        amount: balanceAmount,
        target_period: P5_PERIOD_MAY,
        reason: 'تسوية رصيد أمانات مستدعى',
        suspense_balance_id: balance.id,
      })
    expect(created.status, `create فروقات — got ${created.status} (${created.text})`).toBe(201)
    const lineId = (created.body as { id: string }).id
    expect(lineId).toBeTruthy()
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/settlement-components/${lineId}/approve`).send({ reason: 'اعتماد تسوية رصيد الأمانات' })
    expect(approved.status, approved.text).toBe(201)

    const { rows: cleared } = await ownerPool().query<{
      cleared_at: Date | null
      cleared_by: string | null
      cleared_to_ref: string | null
    }>(
      `SELECT cleared_at, cleared_by, cleared_to_ref FROM suspense_balance WHERE id = $1`,
      [balance.id],
    )
    expect(cleared[0]?.cleared_at, 'the component clears the balance in the same transaction').not.toBeNull()
    expect(cleared[0]?.cleared_by, 'who cleared it is the فروقات actor (0510:261)').toBe(checker.userAccountId)
    expect(
      cleared[0]?.cleared_to_ref,
      'the balance names the line that settled it (0510:262)',
    ).toBe(lineId)

    // The held list keeps ONLY open balances (cleared_at IS NULL): the row is gone.
    const heldAfter = await agent.get('/api/payments/held?channel=bank')
    expect(heldAfter.status, heldAfter.text).toBe(200)
    const afterEnvelope = heldPaymentsResponseSchema.parse(heldAfter.body)
    expect(afterEnvelope.total_row_count, 'a cleared balance is no longer parked money').toBe(0)

    // The component's amount IS the balance's — served strings, compared as exact decimals
    // (INV-6: no new truncation, and never a JavaScript float).
    const list = await agent.get(
      `/api/settlement-components?person=${encodeURIComponent(month.person.id)}&period=${P5_PERIOD_MAY}`,
    )
    expect(list.status, list.text).toBe(200)
    const listEnvelope = settlementComponentsListResponseSchema.parse(list.body)
    const componentRow = listEnvelope.rows.find((row) => row.id === lineId)
    if (!componentRow) throw new Error('the created component is not in the served list')
    expect(
      Money.of(componentRow.amount, 4).eq(Money.of(balanceAmount, 2)),
      `the component amount ${componentRow.amount} is the balance ${balanceAmount} (INV-6)`,
    ).toBe(true)

    // 409 — the balance is cleared ONCE (CONVENTIONS §4).
    const again = await agent
      .post('/api/settlement-components')
      .set('Idempotency-Key', 'p5-recall-clear-2')
      .send({
        payslip_id: slip.id,
        settlement_category_id: positiveCategory,
        amount: balanceAmount,
        target_period: P5_PERIOD_MAY,
        reason: 'إعادة إقفال الرصيد نفسه',
        suspense_balance_id: balance.id,
      })
    expect(again.status, `re-clearing — got ${again.status} (${again.text})`).toBe(409)
    expect((again.body as ErrorEnvelope).code).toBe('ValidationFailed')

    // 409 — a balance belonging to ANOTHER person is not cleared onto this payslip.
    const otherPerson = await seedPersonFixture({ n: 9702, nameAr: 'شخص آخر' })
    const foreignBalance = await seedSuspenseBalanceFixture({
      personId: otherPerson.id,
      amount: '10.00',
      reason: 'hold',
    })
    const wrongPerson = await agent
      .post('/api/settlement-components')
      .set('Idempotency-Key', 'p5-recall-clear-3')
      .send({
        payslip_id: slip.id,
        settlement_category_id: positiveCategory,
        amount: '10.00',
        target_period: P5_PERIOD_MAY,
        reason: 'رصيد يخص شخصاً آخر',
        suspense_balance_id: foreignBalance.id,
      })
    expect(
      wrongPerson.status,
      `another person's balance — got ${wrongPerson.status} (${wrongPerson.text})`,
    ).toBe(409)
    expect((wrongPerson.body as ErrorEnvelope).code).toBe('ValidationFailed')
  })

  it('TENANCY — POST /api/settlement-components against a first-entity balance is 404 to the second entity', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      classify: false,
      workedDays: [],
    })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const category = lookups.settlementCategoryIds[0] ?? 'P5-CATEGORY'
    const targetPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: targetPeriod.id,
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      lines: [],
    })
    const balance = await seedSuspenseBalanceFixture({
      personId: month.person.id,
      amount: '568.33',
      reason: 'recall',
      source: 'recall',
    })

    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post('/api/settlement-components')
      .set('Idempotency-Key', 'p5-recall-clear-tenancy-control')
      .send({
        payslip_id: slip.id,
        settlement_category_id: category,
        amount: '568.33',
        target_period: P5_PERIOD_MAY,
        reason: 'مراقبة النطاق',
        suspense_balance_id: balance.id,
      })
    expect(
      controlResponse.status,
      `the same-entity call reaches the service — got ${controlResponse.status} (${controlResponse.text})`,
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post('/api/settlement-components')
      .set('Idempotency-Key', 'p5-recall-clear-tenancy-foreign')
      .send({
        payslip_id: slip.id,
        settlement_category_id: category,
        amount: '568.33',
        target_period: P5_PERIOD_MAY,
        reason: 'نطاق أجنبي',
        suspense_balance_id: balance.id,
      })
    expect(response.status, 'never 403 (PD-164)').not.toBe(403)
    expect(response.status, response.text).toBe(404)
    expect((response.body as ErrorEnvelope).code).toBe('NotFoundException')
  })
})
