import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E2E-008: P-11 misreported why the month could not close.
 *
 *   **The halt reason.** A halted `ss_pot_missing` slip reached the close-blocker list as
 *   kind `negative_net` (`HALT_QUEUE_KIND`'s fallback), so P-11 read «صافي سالب». The item
 *   now carries the slip's own `halt_reason`.
 *
 *   **The payment run.** Approve-close refuses 409 `no_payment_run` without a completed or
 *   frozen payment run, and an override cannot make a halted run complete. The matrix row
 *   now serves `payment_run_status` so the checklist shows that precondition.
 */

async function seedHaltedMonth() {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n: 881 })
  const contract = await seedContractFixture({
    n: 881,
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
  return { org, period, slip }
}

describe('P-11 · the close names the halt and the payment-run precondition (E2E-008)', () => {
  let app: TestApp
  let reader: Agent

  beforeEach(async () => {
    app = await createTestApp()
    reader = (await app.asStaffWith(['payroll.period.read'])).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  async function matrixRow(departmentId: string) {
    const res = await reader.get(`/api/payroll/periods?from=${P5_PERIOD_MAY}&to=${P5_PERIOD_MAY}&limit=500`)
    expect(res.status, res.text).toBe(200)
    return (res.body.rows as Array<Record<string, unknown>>).find((row) => row['department_id'] === departmentId)
  }

  it('a halted ss_pot_missing slip is listed with its own halt reason', async () => {
    const { period, slip } = await seedHaltedMonth()
    const res = await reader.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(res.status, res.text).toBe(200)
    const items = res.body.items as Array<Record<string, unknown>>
    const item = items.find((entry) => entry['queue_item_id'] === slip.id)
    expect(item, JSON.stringify(items)).toBeDefined()
    expect(item?.['halt_reason']).toBe('ss_pot_missing')
  })

  it('the matrix row reports the halted payment run, then the completed one approve would freeze', async () => {
    const { org, period } = await seedHaltedMonth()
    expect((await matrixRow(org.openDepartmentId))?.['payment_run_status']).toBe('halted')

    // A later halted rerun does not hide an earlier completed run: approve would freeze it.
    await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed', sequence: 2 })
    await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'halted', sequence: 3 })
    expect((await matrixRow(org.openDepartmentId))?.['payment_run_status']).toBe('completed')
  })

  it('a period with no payment run reports null', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    expect((await matrixRow(org.openDepartmentId))?.['payment_run_status']).toBeNull()
  })
})
