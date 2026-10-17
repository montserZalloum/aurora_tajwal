import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { advanceListResponseSchema } from '@tajwal/contracts'
import { createAdvanceService, type PersonLevelPassInput } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'
import { ownerPool } from '../../setup.js'

const RECOVERY_CTX: WriteContext = {
  actorId: 'p5-advance-list-recovered',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-advance-list-recovered',
}

function repaymentPass(options: {
  personId: string
  contractId: string
  runId: string
  periodId: string
}): PersonLevelPassInput {
  const payslipId = `P5-ADV-LIST-${options.runId}`
  return {
    personId: options.personId,
    yearMonth: P5_PERIOD_MAY,
    payrollRunId: options.runId,
    slips: [{
      payslipId,
      employmentContractId: options.contractId,
      accountingPeriodId: options.periodId,
      payCycleId: null,
      netSoFar: '600.0000',
      isPersonPrimary: true,
    }],
    primaryPayslipId: payslipId,
    resolved: {},
    taxableBase: '0.0000',
    resolvedRuleIds: {},
  } as PersonLevelPassInput
}

/**
 * `gates/p5/advances-list.spec.ts` — P5-FIX-01.
 *
 * spec §4 named no `GET /advances`; P-6 (`app/test/pages/p06.spec.tsx:50-56`) serves one
 * at `GET /api/advances?cycle=` in the `{rows, total_row_count}` envelope (PD-94), and
 * `serveList()` (`p06.spec.tsx:213-217`) is the served shape this route honours. The
 * permission is the module's existing read code `payroll.advance.read`
 * (`api/test/authz/matrix.ts:1619`) — no code is invented.
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The seeded advances are the SUBJECT (`seedAdvanceFixture` is
 *   permitted for the advance list); the rows, their order and the count are the route's
 *   outcome.
 * - **Golden not from the SUT.** The ordering rule `created_at DESC, id` is the task's
 *   and CONVENTIONS §4's; the count is the envelope's own `total_row_count` (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list, never the first
 *   entity's rows (PD-191, CONVENTIONS §5) — and never a 403, which would be the
 *   permission guard wearing the wrong clothes.
 * - **422 for an unknown key.** The query schema is a `strictObject`; Zod's refusal is
 *   422 (PD-178).
 */

describe('gate p5 · advances-list: GET /advances is scoped, filtered and counted (PD-94, PD-191)', () => {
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

  it('serves the seeded advances in a {rows, total_row_count} envelope, newest created_at first', async () => {
    const person = await seedPersonFixture({ n: 9001 })
    const first = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '50.0000',
      status: 'requested',
    })
    const later = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '75.0000',
      status: 'requested',
    })

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/advances')
    expect(response.status, response.text).toBe(200)
    const envelope = advanceListResponseSchema.parse(response.body)
    expect(envelope.total_row_count, 'PD-94: total_row_count is the envelope’s own count').toBe(2)
    expect(envelope.rows.map((row) => row.id).toSorted()).toEqual([first.id, later.id].toSorted())
    expect(envelope.rows.every((row) => row.person_name_ar === person.nameAr)).toBe(true)
    expect(envelope.rows.every((row) => row.master_job_number === person.masterJobNumber)).toBe(true)
    expect(envelope.rows.every((row) => row.recovered_amount === '0.0000' && row.outstanding_amount === '0.0000')).toBe(true)

    const times = envelope.rows.map((row) => Date.parse(row.created_at))
    expect(times, 'rows are not ordered created_at DESC').toEqual([...times].toSorted((a, b) => b - a))
  })

  it('projects one real recovered instalment as approved minus recovered through GET /advances', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, status: 'running' })
    const advance = await seedAdvanceFixture({
      personId: month.person.id,
      requestedAmount: '100.0000',
      approvedAmount: '100.0000',
      status: 'disbursed',
      voucherNo: 'P5-ADV-LIST-ONE-RECOVERED',
      channel: 'bank',
      installments: [
        { sequence: 1, duePeriod: P5_PERIOD_MAY, amount: '40.0000' },
        { sequence: 2, duePeriod: '2026-06', amount: '60.0000' },
      ],
    })
    const [repayment] = await createAdvanceService().repaymentLines(
      repaymentPass({ personId: month.person.id, contractId: month.contract.id, runId: run.id, periodId: period.id }),
      { ...RECOVERY_CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(repayment?.exactAmount).toBe('40.0000')
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '40.0000',
      net: '560.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '40.0000' }],
    })
    await createAdvanceService().markPosted(
      [{ advanceInstallmentIds: repayment!.advanceInstallmentIds, payslipLineId: slip.lineIds[0]! }],
      { ...RECOVERY_CTX, legalEntityId: month.org.legalEntityId, payrollRunId: run.id } as WriteContext,
    )
    const { rows: installmentRows } = await ownerPool().query<{ sequence: number; posted: boolean }>(
      `SELECT sequence, posted_payslip_line_id IS NOT NULL AS posted
         FROM advance_installment WHERE advance_id = $1 ORDER BY sequence`,
      [advance.id],
    )
    expect(installmentRows).toEqual([{ sequence: 1, posted: true }, { sequence: 2, posted: false }])

    const { agent } = await app.asStaffWith(['payroll.advance.read'])
    const response = await agent.get(`/api/advances?person=${encodeURIComponent(month.person.id)}`)
    expect(response.status, response.text).toBe(200)
    const listed = advanceListResponseSchema.parse(response.body).rows.find((row) => row.id === advance.id)
    expect(listed).toMatchObject({
      approved_amount: '100.0000',
      recovered_amount: '40.0000',
      outstanding_amount: '60.0000',
    })
  })

  it('accepts canonical paging and keeps advance totals over the full set (CONVENTIONS §4)', async () => {
    const person = await seedPersonFixture({ n: 9005 })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '50.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '75.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '100.0000', status: 'requested' })

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/advances', {
      orderKey: 'id',
      totalsKeys: ['by_status', 'outstanding_total'],
      limit: 1,
    })
  })

  it('filters by person', async () => {
    const kept = await seedPersonFixture({ n: 9002 })
    const other = await seedPersonFixture({ n: 9003 })
    await seedAdvanceFixture({ personId: kept.id, requestedAmount: '10.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: other.id, requestedAmount: '20.0000', status: 'requested' })

    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/advances?person=${encodeURIComponent(kept.id)}`)
    expect(response.status, response.text).toBe(200)
    const envelope = advanceListResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.person_id).toBe(kept.id)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/advances?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    const person = await seedPersonFixture({ n: 9004 })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '99.0000', status: 'requested' })

    // CONTROL FIRST (PD-191): the same-entity call must not be empty.
    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/advances')
    expect(advanceListResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/advances')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = advanceListResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity advance').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
