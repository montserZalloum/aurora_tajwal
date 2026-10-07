import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { seedDepartmentFixture } from '../../fixtures/p2/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { readPayrollClassificationScope } from '../../../src/money/payroll/run/inputs.js'

describe('payroll classification includes a stale re-attribution shell in its contract repair', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app.close() })

  it('reclassifies a voided shell outside the contract home department before measuring coverage', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: true, approvalState: 'unsigned',
    })
    const homeDepartment = await seedDepartmentFixture({ n: 9284, siteId: month.org.siteId })
    await ownerPool().query(
      `UPDATE employment_contract SET department_id = $2 WHERE id = $1`,
      [month.contract.id, homeDepartment.id],
    )
    await ownerPool().query(
      `UPDATE attendance_record SET voided_by_reattribution = true
        WHERE employment_contract_id = $1 AND entry_date BETWEEN '2026-05-01' AND '2026-05-31'`,
      [month.contract.id],
    )
    await ownerPool().query(
      `UPDATE day_classification
          SET classifier_version = 0, input_hash = 'from-classifier-version-zero'
        WHERE employment_contract_id = $1`,
      [month.contract.id],
    )
    const period = await seedAccountingPeriodFixture({ departmentId: homeDepartment.id, yearMonth: month.period })
    const scopeRun = await seedPayrollRunFixture({
      accountingPeriodId: period.id, versionKind: 'post_audit', status: 'completed',
    })
    const payrollScope = await readPayrollClassificationScope(scopeRun.id)
    expect(payrollScope.departmentMismatchContractIds).toContain(month.contract.id)
    const { agent } = await app.asStaff()

    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'payroll-voided-shell-reclassification-1')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })

    expect(response.status, response.text).toBe(201)
    const { rows } = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
      `SELECT scope_kind, scope_ref FROM classification_run
        WHERE trigger_kind = 'payroll_run' AND period = $1
        ORDER BY started_at DESC LIMIT 2`, [month.period])
    expect(rows).toContainEqual({ scope_kind: 'contract', scope_ref: month.contract.id })
  })
})
