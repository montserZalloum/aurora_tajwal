import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import { seedPayrollRuleLayer, seedPayrollMonthFixture, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

let app: TestApp
beforeAll(async () => { app = await createTestApp() })
afterAll(async () => { await app?.close() })

// A synthetic, owner-role fixture for the reusable action smoke, never customer data.
it('provisions an open July salary of 290 for the E01 maker/checker UI smoke', async () => {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({ period: '2026-07', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '290.0000', ssEnrolled: false, hoursPerDay: 8, restWeekdays: [5], approvalState: 'unsigned' })
  await ownerPool().query("UPDATE person SET name_ar='موظف اختبار E01' WHERE id=$1", [month.person.id])
  const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
  await ownerPool().query("UPDATE settlement_category SET name_ar='خصم لمرة واحدة' WHERE id=$1", [lookups.settlementCategoryIds[1]])
  const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-07', status: 'open' })
  await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: '2026-07' })
  const reads = ['lookups.lookup.read', 'identity.person.read', 'payroll.payslip.read', 'payroll.run.read', 'payroll.period.read']
  for (const [login, role, permissions] of [
    ['GX-ADJ-MAKER', 'payroll_accountant', [...reads, 'payroll.settlement_component.write']],
    ['GX-ADJ-CHECKER', 'payroll_manager', [...reads, 'payroll.settlement_component.write', 'payroll.override.approve']],
  ] as const) {
    await seedUser({ id: login, login, realm: 'staff', password: process.env.SEED_DEFAULT_PASSWORD ?? 'GxAdjFixturePassword2026!', roles: [{ code: role, permissions: [...permissions] }], scopes: [{ kind: 'legal_entity', ref: month.org.legalEntityId }] })
  }
  const run = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'audit' }, { actorId: 'GX-ADJ-MAKER', actorRole: 'payroll_accountant', realm: 'staff', requestId: 'gx-adj-ui-fixture' })
  const { rows } = await ownerPool().query('SELECT net::text FROM payslip WHERE payroll_run_id=$1 AND person_id=$2', [run.run_id, month.person.id])
  expect(rows[0]?.net).toBe('290.0000')
  if (process.env.TAJWAL_ADJ_UI_DUMP) {
    const source = process.env.TEST_DATABASE_URL!
    if (!new URL(source).pathname.startsWith('/tajwal_test_gx_adj')) throw new Error('refuse a foreign UI fixture database')
    execFileSync('pg_dump', ['-Fc', '--file', process.env.TAJWAL_ADJ_UI_DUMP, source])
  }
})
