import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-R02-003 — payroll PICKS UP a contract allowance E-3 wrote, at the expected amount.
 *
 * The writer spec (`kernel/identity/e3-contract-allowance.spec.ts`) proves the route; this
 * one proves the other end: the run reads the row the operation created and prices it as
 * `allowance_general`, prorated by the §2.8/DD-14 pair (worked days ÷ pattern days) that
 * T09's calculator already applies. The customer's Run 02 general allowance is 50 JOD for
 * a monthly contract; with 25 of May's 26 pattern work days worked, the line is
 * `50 × 25/26 = 48.0769` at the line's 4 dp.
 *
 * The allowance is created through the REAL HTTP route (not `seedContractAllowanceFixture`)
 * because the gap this closes is the input path: a helper that wrote the row directly would
 * have been green before the fix and proved nothing.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-allowance-pickup',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-allowance-pickup',
}

/** May 2026's Fridays are rest days; every other day is a pattern work day — except day 4. */
const FRIDAYS = new Set([1, 8, 15, 22, 29])
const WORKED_DAYS = Array.from({ length: 31 }, (_, index) => index + 1).filter(
  (day) => !FRIDAYS.has(day) && day !== 4,
)

async function generalLineOf(slipId: string): Promise<Record<string, unknown> | undefined> {
  const lines = await payslipLines(slipId)
  return lines.find((line) => line.line_type === 'allowance_general')
}

describe('E2E-R02-003 · the run prices the allowance E-3 wrote (50 × 25/26)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('a 50.0000 general allowance yields 48.0769 on the May slip', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: WORKED_DAYS,
    })

    // The customer's own input, through the E-3 route.
    const { agent } = await app.asStaff()
    const created = await agent.post(`/api/contracts/${month.contract.id}/allowances`).send({
      scope: 'general',
      amount: '50.0000',
      valid_from: '2026-01-01',
      reason: 'بدل عام شهري من ملف الموظف',
    })
    expect(created.status, 'the allowance was accepted before the run').toBe(201)

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slip = slips[0]
    if (!slip) throw new Error('the run produced no payslip for the subject')

    const line = await generalLineOf(slip.id)
    expect(line, 'the run carries the general allowance line').toBeDefined()
    // 50.0000 × 25 ÷ 26 = 48.076923… ⇒ 48.0769 at the line's 4 dp (INV-6).
    expect(line?.amount, 'spec §2.8 / DD-14: worked ÷ pattern').toBe('48.0769')
  })

  it('a contract with no allowance carries no allowance line (negative control)', async () => {
    await seedPayrollRuleLayer()
    await seedTaxBracketsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: WORKED_DAYS,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    expect(await generalLineOf(slips[0]!.id)).toBeUndefined()
  })
})
