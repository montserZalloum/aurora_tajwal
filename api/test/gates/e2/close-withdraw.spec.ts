import type { Agent } from 'supertest'
import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E2E-009: a month proposed while its only payment run was halted could never leave
 * `proposed` — close requires the latest payment run to be frozen (`run_not_frozen`), P-2's
 * `start()` refuses any period that is not `open`/`reopened`, and reopen needs `closed`.
 *
 *   **Propose refuses it.** `proposeClose` requires an explicitly frozen latest payment run,
 *   even after every halted-slip blocker has been overridden.
 *
 *   **A proposed month can go back.** `POST …/withdraw-close` (the proposer withdraws, or the
 *   approver sends it back) returns it to `open` — `reopened` when it had been reopened — with
 *   a mandatory reason, an audit row and an `approval_action(decision = 'withdraw')`. `open`
 *   is exactly what `start()` (`run/service.ts`) accepts, so P-2 can run the month again.
 */

async function seedHaltedMonth() {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n: 891 })
  const contract = await seedContractFixture({
    n: 891,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
  const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'halted' })
  const slip = await seedPayslipFixture({
    payrollRunId: run.id,
    personId: person.id,
    contractId: contract.id,
    isPrimary: true,
    gross: '500',
    deductions: '0',
    net: '500',
    status: 'halted',
    haltReason: 'ss_pot_missing',
    periodRef: P5_PERIOD_MAY,
  })
  return { org, period, run, slip }
}

async function seedProposedMonth(agent: Agent, key: string) {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
  const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
  const frozen = await agent
    .post(`/api/payroll/runs/${run.id}/freeze`)
    .set('Idempotency-Key', `${key}-freeze`)
    .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
  expect(frozen.status, `freeze the final payment run — got ${frozen.status} (${frozen.text})`).toBe(201)
  const proposed = await agent
    .post(`/api/payroll/periods/${period.id}/propose-close`)
    .set('Idempotency-Key', key)
    .send({})
  expect(proposed.status, proposed.text).toBe(200)
  return period
}

async function periodRow(id: string) {
  const { rows } = await ownerPool().query<{ status: string; proposed_by: string | null; proposed_at: Date | null }>(
    `SELECT status, proposed_by, proposed_at FROM accounting_period WHERE id = $1`,
    [id],
  )
  return rows[0]
}

describe('P-11 · a halted month cannot be proposed, and a proposed month can be withdrawn (E2E-009)', () => {
  let app: TestApp
  let proposer: { agent: Agent; userAccountId: string }
  let approver: { agent: Agent; userAccountId: string }

  beforeEach(async () => {
    app = await createTestApp()
    proposer = await app.asStaff()
    approver = await app.asStaff()
  })

  afterEach(async () => {
    await app?.close()
  })

  it('propose refuses a not-frozen latest run even after halted-slip blockers are overridden', async () => {
    const { period, run, slip } = await seedHaltedMonth()

    const override = await approver.agent
      .post(`/api/payroll/periods/${period.id}/override-blocker`)
      .set('Idempotency-Key', 'e2e-009-override')
      .send({ queue_item_id: slip.id, reason_code_id: null, note: 'تجاوز — اختبار E2E-009' })
    expect(override.status, override.text).toBe(200)

    const cannotFreeze = await proposer.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'e2e-009-freeze-halted')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(cannotFreeze.status, cannotFreeze.text).toBe(409)
    expect((cannotFreeze.body as ErrorEnvelope).details).toMatchObject({ status: 'halted' })

    const proposed = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'e2e-009-propose-halted')
      .send({})
    expect(proposed.status, proposed.text).toBe(409)
    expect((proposed.body as ErrorEnvelope).details).toMatchObject({
      reason: 'run_not_frozen',
      workflow: { state: 'run_not_frozen' },
    })
    expect((await periodRow(period.id))?.status, 'nothing was written').toBe('open')
  })

  it('withdraw returns a proposed month to open with a reason, an audit row and an approval_action', async () => {
    const period = await seedProposedMonth(proposer.agent, 'e2e-009-propose-1')

    const noReason = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'e2e-009-withdraw-no-reason')
      .send({})
    expect(noReason.status, 'a withdraw names its reason').toBe(422)

    const withdrawn = await approver.agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'e2e-009-withdraw-1')
      .send({ note: 'إعادة تشغيل الرواتب بعد تسجيل أجر الضمان' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    expect(withdrawn.body).toEqual({ period_id: period.id, status: 'open' })

    // `open` is what P-2's start() accepts (run/service.ts: open | reopened).
    expect(await periodRow(period.id)).toEqual({ status: 'open', proposed_by: null, proposed_at: null })

    const { rows: actions } = await ownerPool().query<{ decision: string; actor_id: string; note: string | null }>(
      `SELECT decision, actor_id, note FROM approval_action
        WHERE subject_kind = 'accounting_period' AND subject_ref = $1 ORDER BY at, decision`,
      [period.id],
    )
    expect(actions.map((a) => a.decision)).toEqual(['propose', 'withdraw'])
    expect(actions[1]).toMatchObject({
      actor_id: approver.userAccountId,
      note: 'إعادة تشغيل الرواتب بعد تسجيل أجر الضمان',
    })

    const { rows: audits } = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event
        WHERE entity_type = 'accounting_period' AND entity_id = $1 AND after ->> 'withdrawn' = 'true'`,
      [period.id],
    )
    expect(audits).toHaveLength(1)
    expect(audits[0]?.after).toMatchObject({ status: 'open', proposed_by: null })

    // The month can be proposed again, by anyone holding the permission.
    const again = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'e2e-009-propose-again')
      .send({})
    expect(again.status, again.text).toBe(200)
  })

  it('a reopened month withdraws back to reopened', async () => {
    const period = await seedProposedMonth(proposer.agent, 'e2e-009-propose-2')
    await ownerPool().query(`UPDATE accounting_period SET reopened_count = 1 WHERE id = $1`, [period.id])

    const withdrawn = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'e2e-009-withdraw-2')
      .send({ note: 'سحب الاقتراح' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    expect(withdrawn.body).toMatchObject({ status: 'reopened' })
  })

  it('withdraw refuses a month that is not proposed (409) and a caller with neither close permission (403)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })

    const notProposed = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'e2e-009-withdraw-open')
      .send({ note: 'سحب' })
    expect(notProposed.status, notProposed.text).toBe(409)

    const reader = await app.asStaffWith(['payroll.period.read'])
    const denied = await reader.agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'e2e-009-withdraw-denied')
      .send({ note: 'سحب' })
    expect(denied.status).toBe(403)
  })
})
