import { describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createAdvanceService } from '../../../src/money/payroll/advances.factories.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_JULY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * G-59 (owner ruling 13 Oct 2026) — an advance belongs to the PERSON, not to an employment
 * contract: one debt, recovered exactly once from the person's combined pay, surviving
 * contract termination, amendment and a change of primary contract. A workbook row that
 * places the recovery on a particular contract (Cementra Other July 2026: C06's current
 * 50 JOD sits on its second-contract SALARY row 41) is provenance only.
 *
 * The product already keys `advance` and `advance_installment` by person alone (0507: no
 * contract column), recovers once per person-month on the person's primary slip
 * (`run/compute.ts` runPersonLevelPass → choosePrimarySlip) and posts each instalment once
 * (`posted_payslip_line_id IS NULL`). These witnesses pin that behaviour for the shapes the
 * ruling names. Daily contracts at 9.0000/day, July 2026 (26 pattern days, 234.0000 per
 * contract), SS off so the advance is the only deduction.
 *
 * Not here: an AUDIT/post-audit version followed by a payment version (G-49), whose
 * instalment release is being fixed on issues/gx-adj.
 */

const CTX: WriteContext = {
  actorId: 'g59-advance-person',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'g59-advance-person',
}
const ACTOR_ID = 'G59ACTOR00000000000000000'

function actor(org: OrgFixture): ScopeContext {
  return {
    principal: { userAccountId: ACTOR_ID, realm: 'staff', roles: ['hr'], permissions: [...PERMISSIONS], legalEntityId: org.legalEntityId },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: '2026-07-01',
  }
}

async function seedTwoContractPerson() {
  await seedPayrollRuleLayer()
  const base = {
    period: P5_PERIOD_JULY,
    attendanceType: 'يوميات' as const,
    payRateKind: 'daily' as const,
    payRate: '9.0000',
    hoursPerDay: 8,
    contractFrom: '2026-01-01',
    ssEnrolled: false,
  }
  const p = await seedPayrollMonthFixture({ ...base, primary: true })
  const s = await seedPayrollMonthFixture({
    ...base,
    org: p.org,
    personId: p.person.id,
    jobTitleId: p.lookups.jobTitleIds[1]!,
  })
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', 'g59-actor', 'g59-actor', 'active', 'g59') ON CONFLICT DO NOTHING`,
    [ACTOR_ID],
  )
  return { p, s, personId: p.person.id, org: p.org }
}

async function disbursedAdvance(personId: string, amount: string, instalments: number, statementRef: string | null) {
  const advances = createAdvanceService()
  const requested = await advances.request(
    {
      person_id: personId,
      requested_amount: amount,
      pay_cycle_id: null,
      request_window_id: null,
      statement_ref: statementRef,
      issue_date: '2026-06-15',
      first_due_period: P5_PERIOD_JULY,
      instalment_mode: 'count',
      instalment_count: instalments,
      instalment_amount: null,
    },
    CTX,
  )
  const id = requested.advance.id
  await advances.review(id, { approved_amount: null, note: null }, CTX)
  await advances.approve(id, { note: null }, CTX)
  await advances.voucher(id, { voucher_no: `G59-${id.slice(-8)}`, statement_ref: statementRef }, CTX)
  await advances.disburse(id, { channel: 'bank' }, CTX)
  return id
}

async function runMonth(departmentId: string, yearMonth: string) {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth })
  await completeDepartmentDaysFixture({ departmentId, yearMonth })
  return (await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)).run_id
}

/** Every advance_repayment line of the person in the run, with the contract of its slip. */
async function repayments(runId: string, personId: string) {
  const { rows } = await ownerPool().query<{ contract_id: string; amount: string; primary: boolean }>(
    `SELECT p.employment_contract_id AS contract_id, l.amount::text AS amount, p.is_person_primary AS primary
       FROM payslip p JOIN payslip_line l ON l.payslip_id = p.id
      WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'advance_repayment'
      ORDER BY p.employment_contract_id`,
    [runId, personId],
  )
  return rows
}

async function postings(advanceId: string) {
  const { rows } = await ownerPool().query<{ sequence: number; due_period: string; run_id: string | null }>(
    `SELECT ai.sequence, ai.due_period, p.payroll_run_id AS run_id
       FROM advance_installment ai
       LEFT JOIN payslip_line l ON l.id = ai.posted_payslip_line_id
       LEFT JOIN payslip p ON p.id = l.payslip_id
      WHERE ai.advance_id = $1 ORDER BY ai.sequence`,
    [advanceId],
  )
  return rows
}

describe('G-59 · an advance is the person’s debt, recovered once whatever happens to the contracts', () => {
  it('two concurrent contracts: one deduction on the primary slip, even when the workbook files it on the second row', async () => {
    const { p, personId } = await seedTwoContractPerson()
    // C06's shape: provenance points at the SECOND contract's SALARY row.
    const advanceId = await disbursedAdvance(personId, '50.0000', 1, 'Salary_7_2026 SALARY!row 41 (S)')
    const runId = await runMonth(p.department.id, P5_PERIOD_JULY)

    expect(await repayments(runId, personId)).toEqual([{ contract_id: p.contract.id, amount: '50.0000', primary: true }])
    expect((await postings(advanceId)).map((row) => row.run_id)).toEqual([runId])
    const { rows } = await ownerPool().query<{ statement_ref: string | null }>(
      `SELECT statement_ref FROM advance WHERE id = $1`,
      [advanceId],
    )
    expect(rows[0]!.statement_ref, 'the workbook association is kept as provenance').toBe('Salary_7_2026 SALARY!row 41 (S)')

    // The settlement nets the debt once from the combined pay: 234 + 234 − 50.
    await freezePaymentRunForTest(runId, CTX)
    const assembled = await createSettlementService().assemble({ period: P5_PERIOD_JULY, person_id: personId }, CTX)
    expect(assembled.settlement.payslip_ids).toHaveLength(2)
    expect(assembled.settlement.net).toBe('418.0000')
  }, 120_000)

  it('a change of primary contract moves where the line lands, never how often it is taken', async () => {
    const { p, s, personId, org } = await seedTwoContractPerson()
    const advanceId = await disbursedAdvance(personId, '150.0000', 1, null)
    await createContractService().setPrimary(s.contract.id, { note: 'G-59 witness' }, actor(org))
    const runId = await runMonth(p.department.id, P5_PERIOD_JULY)
    expect(await repayments(runId, personId)).toEqual([{ contract_id: s.contract.id, amount: '150.0000', primary: true }])
    expect((await postings(advanceId)).map((row) => row.run_id)).toEqual([runId])
  }, 120_000)

  it('an amendment of the primary contract carries the debt to the successor slip, once', async () => {
    const { p, personId, org } = await seedTwoContractPerson()
    const advanceId = await disbursedAdvance(personId, '100.0000', 1, null)
    const { successor } = await createContractService().amend(
      p.contract.id,
      { effective_from: '2026-07-02', changes: { device_work_code: 'CEMO-P' }, reason: 'G-59 witness' },
      actor(org),
    )
    const runId = await runMonth(p.department.id, P5_PERIOD_JULY)
    expect(await repayments(runId, personId)).toEqual([{ contract_id: successor.id, amount: '100.0000', primary: true }])
    expect((await postings(advanceId)).map((row) => row.run_id)).toEqual([runId])
  }, 120_000)

  it('terminating the primary contract does not strand the debt: July once, August from the remaining contract', async () => {
    const { p, s, personId, org } = await seedTwoContractPerson()
    const advanceId = await disbursedAdvance(personId, '200.0000', 2, null)
    await createContractService().close(
      p.contract.id,
      { effective_to: '2026-07-16', reason_code_id: await seedReasonCode({ domain: 'contract_close', code: 'G59' }), note: null },
      actor(org),
    )
    await createClassificationRunner().run({ scope: 'person', ref: personId, period: P5_PERIOD_JULY }, CTX)
    const july = await runMonth(p.department.id, P5_PERIOD_JULY)
    const julyLines = await repayments(july, personId)
    expect(julyLines.map((row) => row.amount)).toEqual(['100.0000'])

    await seedPayrollMonthFixture({
      period: '2026-08',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '9.0000',
      hoursPerDay: 8,
      contractId: s.contract.id,
      personId,
      org,
    })
    const august = await runMonth(s.department.id, '2026-08')
    expect(await repayments(august, personId)).toEqual([{ contract_id: s.contract.id, amount: '100.0000', primary: true }])
    expect(await postings(advanceId)).toEqual([
      { sequence: 1, due_period: P5_PERIOD_JULY, run_id: july },
      { sequence: 2, due_period: '2026-08', run_id: august },
    ])
  }, 120_000)

  it('a recomputed payment version re-owns the instalment: still one deduction, settled once', async () => {
    const { p, personId } = await seedTwoContractPerson()
    const advanceId = await disbursedAdvance(personId, '120.0000', 1, null)
    const first = await runMonth(p.department.id, P5_PERIOD_JULY)
    const period = await ownerPool().query<{ accounting_period_id: string }>(
      `SELECT accounting_period_id FROM payroll_run WHERE id = $1`,
      [first],
    )
    const second = (
      await createPayrollRunService().start(
        { accounting_period_id: period.rows[0]!.accounting_period_id, version_kind: 'payment' },
        CTX,
      )
    ).run_id
    expect(await repayments(second, personId)).toEqual([{ contract_id: p.contract.id, amount: '120.0000', primary: true }])
    expect((await postings(advanceId)).map((row) => row.run_id)).toEqual([second])

    await freezePaymentRunForTest(second, CTX)
    const assembled = await createSettlementService().assemble({ period: P5_PERIOD_JULY, person_id: personId }, CTX)
    expect(assembled.settlement.net, '234 + 234 − 120, from the frozen version only').toBe('348.0000')
  }, 120_000)
})
