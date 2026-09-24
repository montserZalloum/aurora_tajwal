import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-CLASSCOV / phase-4 §2.9: payroll starts own a snapshot-pinned classification pass.
 * A month fixture with records but no day rows must be classified before payroll's
 * input reader can interpret absent rows as paid absences.
 */
describe('payroll run reclassifies inside its start transaction', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('classifies a previously unclassified month against the run snapshot', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4, 5],
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: month.period,
    })
    const { agent, userAccountId } = await app.asStaff()
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-classification-reclassifies-1')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })

    expect(response.status, response.text).toBe(201)
    const runId = (response.body as { run_id: string }).run_id
    const { rows: runs } = await ownerPool().query<{
      rule_snapshot_id: string
      status: string
    }>(`SELECT rule_snapshot_id, status FROM payroll_run WHERE id = $1`, [runId])
    expect(runs[0]?.status).toMatch(/^(completed|halted)$/)

    const { rows: classificationRuns } = await ownerPool().query<{
      trigger_kind: string
      rule_set_id: string
      scope_kind: string
      period: string
      triggered_by: string | null
    }>(
      `SELECT trigger_kind, rule_set_id, scope_kind, period, triggered_by
         FROM classification_run
        WHERE trigger_kind = 'payroll_run' AND triggered_by = $1 AND period = $2
        ORDER BY started_at`,
      [userAccountId, month.period],
    )
    expect(classificationRuns).toHaveLength(1)
    expect(classificationRuns[0]).toMatchObject({
      trigger_kind: 'payroll_run',
      rule_set_id: runs[0]?.rule_snapshot_id,
      scope_kind: 'department',
      period: month.period,
      triggered_by: userAccountId,
    })

    const { rows: classified } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM day_classification
        WHERE employment_contract_id = $1 AND entry_date BETWEEN '2026-05-01' AND '2026-05-31'`,
      [month.contract.id],
    )
    expect(classified[0]?.n).toBe(month.dayCount)
  })
})
