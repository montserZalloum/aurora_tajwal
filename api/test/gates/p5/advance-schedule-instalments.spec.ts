import { describe, expect, it } from 'vitest'
import {
  Money,
  buildAdvanceSchedule,
  countForFixedInstalment,
  rescheduleAdvanceSchema,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createAdvanceService } from '../../../src/money/payroll/index.js'
import { slipTotalsOf } from '../../../src/money/payroll/slip-totals.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Gap E2E-R02-007 (P-6) — the advance schedule: generation, validation, reschedule and
 * immutability, plus the run pickup that turns a May instalment into May's
 * `advance_repayment` line.
 *
 * The model (`api/src/money/payroll/advances/service.ts`): the request captures the PLAN
 * (issue date, first deduction month, number of instalments), the instalment ROWS are
 * still written at DISBURSEMENT, the balance is `approved − Σ POSTED` (BR-12), and
 * `repaymentLines` is the run's own pickup. The split is the contracts'
 * `buildAdvanceSchedule` — exact 4-dp integers, last instalment absorbs the remainder
 * (`=1000/3` ⇒ `333.3333 + 333.3333 + 333.3334`).
 *
 * The P-6 spec (100 JOD issued 2026-04-15, one May instalment) is `it` 5 below: May's
 * pickup returns `100.0000` and April's returns nothing.
 */

const CTX: WriteContext = {
  actorId: 'gap7-advances',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'gap7-advances-spec',
}

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'gap7-reader',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.advance.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

/** Drive request → review → approve → voucher → disburse, returning the advance id. */
async function disburseThroughWorkflow(input: {
  personId: string
  amount: string
  issueDate: string
  firstDuePeriod: string
  instalmentCount?: number
  instalmentAmount?: string
  approvedAmount?: string
  voucherNo: string
}): Promise<string> {
  const advances = createAdvanceService()
  const created = await advances.request(
    {
      person_id: input.personId,
      requested_amount: input.amount,
      pay_cycle_id: null,
      request_window_id: null,
      statement_ref: null,
      issue_date: input.issueDate,
      first_due_period: input.firstDuePeriod,
      instalment_mode: input.instalmentAmount !== undefined ? 'amount' : 'count',
      instalment_count: input.instalmentCount ?? null,
      instalment_amount: input.instalmentAmount ?? null,
    },
    CTX,
  )
  const id = created.advance.id
  await advances.review(id, { approved_amount: input.approvedAmount ?? null, note: null }, CTX)
  await advances.approve(id, { note: null }, CTX)
  await advances.voucher(id, { voucher_no: input.voucherNo, statement_ref: null }, CTX)
  await advances.disburse(id, { channel: 'bank' }, CTX)
  return id
}

describe('gap E2E-R02-007 · the instalment split is exact and 4-dp (INV-6)', () => {
  it('=1000/3 is 333.3333 + 333.3333 + 333.3334, summing exactly to the amount', () => {
    const rows = buildAdvanceSchedule({
      amount: '1000.0000',
      first_due_period: '2026-05',
      instalment_count: 3,
    })
    expect(rows.map((row) => row.amount)).toEqual(['333.3333', '333.3333', '333.3334'])
    expect(rows.map((row) => row.due_period)).toEqual(['2026-05', '2026-06', '2026-07'])
    const total = Money.sum(rows.map((row) => Money.of(row.amount)), 4)
    expect(total.toString(), 'the parts sum EXACTLY to the amount').toBe('1000.0000')
  })

  it('a fixed per-instalment amount is HONOURED: every part is the fixed amount, last the remainder', () => {
    expect(countForFixedInstalment('100.0000', '30.0000')).toBe(4)
    const hundredAtThirty = buildAdvanceSchedule({
      amount: '100.0000',
      first_due_period: '2026-12',
      instalment_amount: '30.0000',
    })
    expect(hundredAtThirty.map((row) => row.amount)).toEqual(['30.0000', '30.0000', '30.0000', '10.0000'])
    // December rolls into the next year.
    expect(hundredAtThirty.map((row) => row.due_period)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03'])
    expect(
      Money.sum(hundredAtThirty.map((row) => Money.of(row.amount)), 4).toString(),
      'the fixed parts sum EXACTLY to the amount',
    ).toBe('100.0000')

    // An exact multiple has no remainder part.
    expect(
      buildAdvanceSchedule({ amount: '90.0000', first_due_period: '2026-05', instalment_amount: '30.0000' })
        .map((row) => row.amount),
    ).toEqual(['30.0000', '30.0000', '30.0000'])
    // A fixed amount larger than the advance yields one instalment of the whole amount.
    expect(
      buildAdvanceSchedule({ amount: '100.0000', first_due_period: '2026-05', instalment_amount: '150.0000' })
        .map((row) => row.amount),
    ).toEqual(['100.0000'])
  })

  it('refuses a plan that gives both a count and a fixed amount, or neither', () => {
    expect(() =>
      buildAdvanceSchedule({
        amount: '100.0000',
        first_due_period: '2026-05',
        instalment_count: 3,
        instalment_amount: '30.0000',
      }),
    ).toThrow(/exactly one/)
    expect(() => buildAdvanceSchedule({ amount: '100.0000', first_due_period: '2026-05' })).toThrow(
      /exactly one/,
    )
  })
})

describe('gap E2E-R02-007 · a reschedule needs a reason (BR-16)', () => {
  it('refuses a first month with neither a reason code nor a note', () => {
    expect(rescheduleAdvanceSchema.safeParse({ first_due_period: '2026-08' }).success).toBe(false)
    expect(
      rescheduleAdvanceSchema.safeParse({ first_due_period: '2026-08', note: 'تأجيل شهر' }).success,
    ).toBe(true)
  })
})

describe('gap E2E-R02-007 · the request captures and validates the plan', () => {
  it('persists issue date / first month / count and refuses a closed or proposed month', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    await seedAccountingPeriodFixture({
      departmentId: person.department.id,
      yearMonth: '2026-06',
      status: 'proposed',
    })

    const advances = createAdvanceService()
    const created = await advances.request(
      {
        person_id: person.person.id,
        requested_amount: '100.0000',
        pay_cycle_id: null,
        request_window_id: null,
        statement_ref: null,
        issue_date: '2026-04-15',
        first_due_period: '2026-05',
        instalment_mode: 'count',
        instalment_count: 1,
      },
      CTX,
    )
    expect(created.advance.first_due_period).toBe('2026-05')
    expect(created.advance.instalment_mode).toBe('count')
    expect(created.advance.instalment_count).toBe(1)
    expect(created.advance.instalment_amount).toBeNull()
    expect(created.advance.issue_date).toBe('2026-04-15')

    await expect(
      advances.request(
        {
          person_id: person.person.id,
          requested_amount: '100.0000',
          pay_cycle_id: null,
          request_window_id: null,
          statement_ref: null,
          first_due_period: '2026-06',
          instalment_count: 1,
        },
        CTX,
      ),
      'a proposed month is not a scheduling target (409/422)',
    ).rejects.toMatchObject({ status: 422 })
  })

  it('materialises a fixed-amount plan at disbursement and re-spreads it at the SAME amount', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const id = await disburseThroughWorkflow({
      personId: person.person.id,
      amount: '100.0000',
      issueDate: '2026-04-15',
      firstDuePeriod: '2026-05',
      instalmentAmount: '30.0000',
      voucherNo: 'GAP7-FIXED-1',
    })

    const installments = await createAdvanceService().installments(
      await readerContext('2026-05-31'),
      id,
      { page: 1, limit: 50 },
    )
    expect(
      installments.rows.map((row) => [row.due_period, row.amount]),
      '100 at 30/month is 30,30,30,10 — NOT an equal 25,25,25,25',
    ).toEqual([
      ['2026-05', '30.0000'],
      ['2026-06', '30.0000'],
      ['2026-07', '30.0000'],
      ['2026-08', '10.0000'],
    ])

    // A reschedule with no count keeps the fixed amount: the new four months are
    // 30,30,30,10 again, not an equal split of 100 over four.
    await createAdvanceService().reschedule(
      id,
      { first_due_period: '2026-09', instalment_count: null, reason_code_id: null, note: 'تأجيل' },
      CTX,
    )
    const after = await createAdvanceService().installments(
      await readerContext('2026-09-30'),
      id,
      { page: 1, limit: 50 },
    )
    expect(after.rows.map((row) => [row.due_period, row.amount])).toEqual([
      ['2026-09', '30.0000'],
      ['2026-10', '30.0000'],
      ['2026-11', '30.0000'],
      ['2026-12', '10.0000'],
    ])
  })

  it('a review that LOWERS the approved amount re-spreads the fixed plan (100 → 70 at 30 ⇒ 30,30,10)', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const id = await disburseThroughWorkflow({
      personId: person.person.id,
      amount: '100.0000',
      approvedAmount: '70.0000',
      issueDate: '2026-04-15',
      firstDuePeriod: '2026-05',
      instalmentAmount: '30.0000',
      voucherNo: 'GAP7-FIXED-2',
    })
    const rows = await createAdvanceService().installments(await readerContext('2026-05-31'), id, {
      page: 1,
      limit: 50,
    })
    expect(rows.rows.map((row) => [row.due_period, row.amount])).toEqual([
      ['2026-05', '30.0000'],
      ['2026-06', '30.0000'],
      ['2026-07', '10.0000'],
    ])
  })
})

describe('gap E2E-R02-007 · the P-6 proof: a May instalment reaches May, not April', () => {
  it('100 JOD issued 2026-04-15 with one May instalment is picked up in May and not April', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: person.department.id,
      yearMonth: '2026-05',
    })
    await seedPayrollRuleLayer()
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })

    const advanceId = await disburseThroughWorkflow({
      personId: person.person.id,
      amount: '100.0000',
      issueDate: '2026-04-15',
      firstDuePeriod: '2026-05',
      instalmentCount: 1,
      voucherNo: 'GAP7-PROOF-1',
    })

    const installments = await createAdvanceService().installments(await readerContext('2026-05-31'), advanceId, {
      page: 1,
      limit: 50,
    })
    expect(installments.rows).toHaveLength(1)
    expect(installments.rows[0]!.due_period).toBe('2026-05')
    expect(installments.rows[0]!.amount).toBe('100.0000')

    const slip = {
      payslipId: 'P5-GAP7-SLIP',
      employmentContractId: person.contract.id,
      accountingPeriodId: period.id,
      payCycleId: null,
      netSoFar: '600.0000',
      isPersonPrimary: true,
    }
    const passInput = {
      personId: person.person.id,
      yearMonth: '2026-05',
      payrollRunId: run.id,
      slips: [slip],
      primaryPayslipId: slip.payslipId,
      resolved: {},
      taxableBase: '0.0000',
      resolvedRuleIds: {},
    }

    // PD-394 / W1: `repaymentLines` is an entity-scoped read — the payroll run's own legal
    // entity travels with the context (see `run/compute.ts`'s `{ ...ctx, legalEntityId }`).
    const runCtx = { ...CTX, legalEntityId: person.org.legalEntityId }
    const april = await createAdvanceService().repaymentLines(
      { ...passInput, yearMonth: '2026-04' },
      runCtx,
    )
    expect(april, 'nothing is due before the first deduction month').toHaveLength(0)

    const may = await createAdvanceService().repaymentLines(passInput, runCtx)
    expect(may).toHaveLength(1)
    expect(may[0]!.lineType).toBe('advance_repayment')
    expect(may[0]!.exactAmount, 'the May pickup is the whole 100.0000').toBe('100.0000')
    expect(may[0]!.advanceInstallmentIds).toEqual([`${advanceId}:1`])
    // The line is a DEDUCTION: `slip-totals.ts` counts `advance_repayment` by absolute
    // value, so the slip's net moves by −100.0000 even though the stored amount is positive.
    const totals = slipTotalsOf([{ lineType: 'advance_repayment', amount: may[0]!.exactAmount }])
    expect(totals.deductions).toBe('100.0000')
    expect(totals.net).toBe('-100.0000')
  })
})

describe('gap E2E-R02-007 · reschedule the unpaid months, audit, and keep history', () => {
  it('re-spreads the outstanding balance, cancels the tail (never deletes) and audits', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'advance', code: 'RESCHED' })
    const { id } = await seedAdvanceFixture({
      personId: person.person.id,
      requestedAmount: '100.0000',
      approvedAmount: '100.0000',
      status: 'disbursed',
      voucherNo: 'GAP7-RESCHED-1',
      channel: 'bank',
      installments: [
        { sequence: 1, duePeriod: '2026-05', amount: '33.3400' },
        { sequence: 2, duePeriod: '2026-06', amount: '33.3300' },
        { sequence: 3, duePeriod: '2026-07', amount: '33.3300' },
      ],
    })

    await createAdvanceService().reschedule(
      id,
      {
        first_due_period: '2026-08',
        instalment_count: 2,
        reason_code_id: reasonCodeId,
        note: null,
      },
      CTX,
    )

    const installments = await createAdvanceService().installments(await readerContext('2026-08-01'), id, {
      page: 1,
      limit: 50,
    })
    expect(installments.rows.map((row) => [row.sequence, row.due_period, row.amount])).toEqual([
      [1, '2026-08', '50.0000'],
      [2, '2026-09', '50.0000'],
    ])

    // The tail is cancelled in place, not deleted (INV-10 grants no DELETE).
    const { rows: cancelled } = await ownerPool().query<{ cancelled_at: string | null }>(
      `SELECT cancelled_at FROM advance_installment WHERE advance_id = $1 AND sequence = 3`,
      [id],
    )
    expect(cancelled[0]?.cancelled_at, 'the shrunk tail row is still present and cancelled').not.toBeNull()

    const { rows: audit } = await ownerPool().query<{ action: string; reason_code_id: string | null }>(
      `SELECT action, reason_code_id FROM audit_event
        WHERE entity_type = 'advance' AND entity_id = $1 ORDER BY at DESC LIMIT 1`,
      [id],
    )
    expect(audit[0], 'the reschedule is audited with its reason code').toMatchObject({
      action: 'update',
      reason_code_id: reasonCodeId,
    })
  })

  it('refuses to touch an unpaid instalment in a proposed month (409)', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    await seedAccountingPeriodFixture({
      departmentId: person.department.id,
      yearMonth: '2026-09',
      status: 'proposed',
    })
    const { id } = await seedAdvanceFixture({
      personId: person.person.id,
      requestedAmount: '100.0000',
      approvedAmount: '100.0000',
      status: 'disbursed',
      voucherNo: 'GAP7-FROZEN-1',
      channel: 'bank',
      installments: [{ sequence: 1, duePeriod: '2026-09', amount: '100.0000' }],
    })

    await expect(
      createAdvanceService().reschedule(
        id,
        { first_due_period: '2026-10', instalment_count: 1, reason_code_id: null, note: 'نقل' },
        CTX,
      ),
      'a proposed month is immutable — the whole reschedule is refused',
    ).rejects.toMatchObject({ status: 409 })
  })

  it('never moves a POSTED instalment; only the unpaid remainder is replanned', async () => {
    const person = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: person.department.id,
      yearMonth: '2026-05',
    })
    await seedPayrollRuleLayer()
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const withholding = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: person.person.id,
      contractId: person.contract.id,
      periodRef: '2026-05',
      gross: '600.0000',
      deductions: '33.3400',
      net: '566.6600',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '33.3400' }],
    })
    const postedLineId = withholding.lineIds[0]!

    const { id } = await seedAdvanceFixture({
      personId: person.person.id,
      requestedAmount: '100.0000',
      approvedAmount: '100.0000',
      status: 'disbursed',
      voucherNo: 'GAP7-POSTED-1',
      channel: 'bank',
      installments: [
        { sequence: 1, duePeriod: '2026-05', amount: '33.3400', postedPayslipLineId: postedLineId },
        { sequence: 2, duePeriod: '2026-06', amount: '33.3300' },
        { sequence: 3, duePeriod: '2026-07', amount: '33.3300' },
      ],
    })

    await createAdvanceService().reschedule(
      id,
      { first_due_period: '2026-08', instalment_count: 1, reason_code_id: null, note: 'دمج الباقي' },
      CTX,
    )

    const { rows } = await ownerPool().query<{ sequence: number; due_period: string; amount: string; posted: string | null }>(
      `SELECT sequence, due_period, amount::text AS amount, posted_payslip_line_id AS posted
         FROM advance_installment WHERE advance_id = $1 ORDER BY sequence`,
      [id],
    )
    expect(rows[0], 'the posted instalment keeps its month, amount and line').toMatchObject({
      sequence: 1,
      due_period: '2026-05',
      amount: '33.3400',
      posted: postedLineId,
    })
    // The unpaid remainder is 66.6600 (100 − 33.3400), replanned into one August part.
    expect(rows[1]).toMatchObject({ sequence: 2, due_period: '2026-08', amount: '66.6600' })
  })
})
