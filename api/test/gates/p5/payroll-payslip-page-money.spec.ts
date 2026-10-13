import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as pagination from '../../../src/platform/http/pagination.js'
import { seedAccountingPeriodFixture, seedPayrollMonthFixture, seedPayrollRuleLayer, seedPayrollRunFixture, seedPayslipFixture } from '../../fixtures/p5/index.js'
import { seedAttendanceRuleLayer, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('QB1-R2-F02 · P-2 row money and whole-set totals', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  async function world() {
    await seedPayrollRuleLayer()
    const first = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', classify: false, workedDays: [] })
    const second = await seedPayrollMonthFixture({ period: first.period, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', org: first.org, classify: false, workedDays: [] })
    const period = await seedAccountingPeriodFixture({ departmentId: first.department.id, yearMonth: first.period })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit', status: 'completed' })
    for (const [index, month] of [first, second].entries()) {
      await seedPayslipFixture({ payrollRunId: run.id, personId: month.person.id, contractId: month.contract.id, periodRef: month.period, gross: index === 0 ? '100.1250' : '200.8750', deductions: index === 0 ? '10.0000' : '20.0000', net: index === 0 ? '90.1250' : '180.8750' })
    }
    const { agent } = await app.asStaff()
    return { run, agent }
  }

  it('returns stored decimal strings on every page while aggregates cover the whole run', async () => {
    const { run, agent } = await world()
    const stored = (await ownerPool().query('SELECT id,gross::text,deductions::text,net::text FROM payslip WHERE payroll_run_id=$1 ORDER BY person_id,id', [run.id])).rows
    const totals = { gross: '301.0000', deductions: '30.0000', net: '271.0000' }
    for (const page of [1, 2, 3]) {
      const response = await agent.get(`/api/payroll/runs/${run.id}/payslips?page=${page}&limit=1`)
      expect(response.status, response.text).toBe(200)
      expect(response.body.total_row_count).toBe(2)
      expect(response.body.totals).toEqual(totals)
      expect(response.body.rows.map(({ id, gross, deductions, net }: Record<string, unknown>) => ({ id, gross, deductions, net }))).toEqual(stored.slice(page - 1, page))
    }
    const empty = await agent.get(`/api/payroll/runs/${run.id}/payslips?halted=true`)
    expect(empty.status, empty.text).toBe(200)
    expect(empty.body).toMatchObject({ rows: [], total_row_count: 0, totals: { gross: '0.0000', deductions: '0.0000', net: '0.0000' } })
  })

  it('preserves review-queue blocks_close rows alongside the same-named count', async () => {
    await seedAttendanceRuleLayer()
    const item = await seedReviewQueueItemFixture({ kind: 'unauthorised_overtime', subjectRef: { employment_contract_id: 'GX-PAGE-CONTRACT', entry_date: '2026-05-04' } })
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/review-queue?kind=unauthorised_overtime')
    expect(response.status, response.text).toBe(200)
    expect(response.body.rows.find((row: { id: string }) => row.id === item.id).blocks_close).toBe(true)
    expect(response.body.totals.blocks_close).toBe(1)
  })

  it('fails the endpoint loudly if its row mapper receives a missing money field', async () => {
    const { run, agent } = await world()
    const original = pagination.pagedList
    const spy = vi.spyOn(pagination, 'pagedList').mockImplementationOnce((client, options) => original(client, {
      ...options,
      mapRow: raw => options.mapRow ? options.mapRow({ ...raw, gross: undefined }) : raw,
    }))
    try {
      const response = await agent.get(`/api/payroll/runs/${run.id}/payslips`)
      expect(response.status, response.text).toBe(500)
      expect(response.body.rows).toBeUndefined()
    } finally {
      spy.mockRestore()
    }
  })
})
