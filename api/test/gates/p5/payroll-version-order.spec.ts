import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { releaseProvisionalAdvancePostings } from '../../../src/money/payroll/advances/service.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import { seedAccountingPeriodFixture, seedAdvanceFixture, seedPayrollMonthFixture, seedPayrollRuleLayer, seedPayrollRunFixture, seedPayslipFixture } from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { createApprovedComponent } from '../../support/approved-component.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const CTX = { actorId: 'gx-version-order', actorRole: 'payroll_accountant', realm: 'staff' as const, requestId: 'gx-version-order' }

describe('QB1-R2-F01 · kind and allocated sequence define the current payroll version', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  async function world() {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '290.0000', ssEnrolled: false, approvalState: 'unsigned' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: month.period })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const { agent } = await app.asStaff()
    const runs: string[] = []
    const slips: string[] = []
    const components: string[] = []
    for (const amount of ['-10.0000', '-20.0000']) {
      const run = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
      runs.push(run.run_id)
      const slip = (await ownerPool().query<{ id: string }>('SELECT id FROM payslip WHERE payroll_run_id=$1 AND person_id=$2', [run.run_id, month.person.id])).rows[0]!
      slips.push(slip.id)
      if (components.length === 0) {
        const component = await createApprovedComponent({ payslip_id: slip.id, settlement_category_id: lookups.settlementCategoryIds[1]!, amount, target_period: month.period, reason: 'اختبار ترتيب النسخ' }, CTX)
        components.push(component.id)
      } else {
        const line = (await ownerPool().query<{ id: string }>("SELECT id FROM payslip_line WHERE payslip_id=$1 AND line_type='settlement_component'", [slip.id])).rows[0]!
        const edited = await agent.put(`/api/settlement-components/${line.id}`).send({ settlement_category_id: lookups.settlementCategoryIds[1]!, amount, target_period: month.period, reason: 'تصحيح النسخة الثانية' })
        expect(edited.status, edited.text).toBe(200)
        const checker = await app.asStaff()
        const approved = await checker.agent.post(`/api/settlement-components/${line.id}/approve`).send({ reason: 'اعتماد التصحيح' })
        expect(approved.status, approved.text).toBe(201)
        components.push(line.id)
      }
    }
    // Deterministic transaction-clock inversion, including microseconds lost on the wire.
    await ownerPool().query("UPDATE payroll_run SET started_at=CASE WHEN id=$1 THEN '2026-01-01 00:00:00.000002+00'::timestamptz ELSE '2026-01-01 00:00:00.000000+00'::timestamptz END WHERE id=ANY($2::text[])", [runs[0], runs])
    return { month, period, agent, runs, slips, components, category: lookups.settlementCategoryIds[1]! }
  }

  it('P-4 selects payment #2 even when payment #1 has the later transaction timestamp', async () => {
    const w = await world()
    // A later audit with a larger per-kind sequence cannot outrank a payment.
    const audit = await seedPayrollRunFixture({ accountingPeriodId: w.period.id, versionKind: 'audit', sequence: 99, status: 'completed' })
    await ownerPool().query("UPDATE payroll_run SET started_at='2100-01-01' WHERE id=$1", [audit.id])
    await seedPayslipFixture({ payrollRunId: audit.id, personId: w.month.person.id, contractId: w.month.contract.id, periodRef: w.month.period, gross: '1.0000', deductions: '0.0000', net: '1.0000' })
    const read = await w.agent.get(`/api/persons/${w.month.person.id}/payslip?period=${w.month.period}`)
    expect(read.status, read.text).toBe(200)
    expect(read.body.slips.map((s: { id: string }) => s.id)).toEqual([w.slips[1]])
    expect(read.body.versions.map((v: { run_id: string }) => v.run_id)).toEqual([w.runs[1], w.runs[0], audit.id])
    expect(read.body.summed_net).toBe('270.0000')
  })

  it('P-7 lists the same actionable version, accepts it, and refuses the superseded slip', async () => {
    const w = await world()
    const list = await w.agent.get(`/api/settlement-components?person=${w.month.person.id}&period=${w.month.period}`)
    expect(list.status, list.text).toBe(200)
    expect(list.body.rows.find((r: { id: string }) => r.id === w.components[1]).read_only).toBe(false)
    expect(list.body.rows.find((r: { id: string }) => r.id === w.components[0]).read_only).toBe(true)
    const body = { settlement_category_id: w.category, amount: '-1.0000', target_period: w.month.period, reason: 'تعديل أحدث نسخة' }
    const current = await w.agent.post('/api/settlement-components').send({ ...body, payslip_id: w.slips[1] })
    expect(current.status, current.text).toBe(201)
    const stale = await w.agent.post('/api/settlement-components').send({ ...body, payslip_id: w.slips[0] })
    expect(stale.status, stale.text).toBe(409)
    const edited = await w.agent.put(`/api/settlement-components/${w.components[1]}`).send(body)
    expect(edited.status, edited.text).toBe(200)
  })

  it('a replacement carries exactly the sequence-2 component, regardless of timestamp order', async () => {
    const w = await world()
    const replacement = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
    const { rows } = await ownerPool().query("SELECT l.amount::text,p.net::text FROM payslip p JOIN payslip_line l ON l.payslip_id=p.id WHERE p.payroll_run_id=$1 AND l.line_type='settlement_component'", [replacement.run_id])
    expect(rows).toEqual([{ amount: '-20.0000', net: '270.0000' }])
  })

  it('freeze, P-12 and P-11 agree on sequence 2 and retain the frozen payment carry boundary', async () => {
    const w = await world()
    const stale = await w.agent.post(`/api/payroll/runs/${w.runs[0]}/freeze`).send({ reason: 'اعتماد النسخة النهائية' })
    expect(stale.status, stale.text).toBe(409)
    const frozen = await w.agent.post(`/api/payroll/runs/${w.runs[1]}/freeze`).send({ reason: 'اعتماد النسخة النهائية' })
    expect(frozen.status, frozen.text).toBe(201)
    const close = await w.agent.get(`/api/payroll/periods/${w.period.id}/close-blockers`)
    expect(close.status, close.text).toBe(200)
    expect(close.body.workflow).toMatchObject({ latest_payment_run_id: w.runs[1], latest_payment_run_status: 'frozen', state: 'settlement_pending' })
    const assembled = await w.agent.post('/api/settlements').send({ period: w.month.period, person_id: w.month.person.id })
    expect(assembled.status, assembled.text).toBe(201)
    expect(assembled.body.settlement.payslip_ids).toEqual([w.slips[1]])
    expect(assembled.body.settlement.net).toBe('270.0000')
    const replacement = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
    const { rows } = await ownerPool().query("SELECT l.amount::text FROM payslip p JOIN payslip_line l ON l.payslip_id=p.id WHERE p.payroll_run_id=$1 AND l.line_type='settlement_component'", [replacement.run_id])
    expect(rows, 'no carry from an older provisional version around the frozen payment').toEqual([])
  })

  it('a lower-kind start cannot reclaim the current payment advance owner', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const advance = await seedAdvanceFixture({ personId: month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-LOWER-KIND', channel: 'cash', installments: [{ sequence: 1, duePeriod: month.period, amount: '100.0000' }] })
    const payment = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const before = (await ownerPool().query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1', [advance.id])).rows[0]!
    expect(before.posted_payslip_line_id).toBeTruthy()
    const audit = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit', sequence: 99, status: 'running' })
    const entity = (await ownerPool().query<{ legal_entity_id: string }>('SELECT legal_entity_id FROM payroll_run WHERE id=$1', [payment.run_id])).rows[0]!
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await releaseProvisionalAdvancePostings(client, audit.id, entity.legal_entity_id)
      const pointer = (await client.query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1', [advance.id])).rows[0]!
      expect(pointer).toEqual(before)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('compute reclaims an older cross-kind advance owner even when its timestamp is later', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const advance = await seedAdvanceFixture({ personId: month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-VERSION-ORDER', channel: 'cash', installments: [{ sequence: 1, duePeriod: month.period, amount: '100.0000' }] })
    const audit = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'audit' }, CTX)
    await ownerPool().query("UPDATE payroll_run SET started_at='2099-01-01' WHERE id=$1", [audit.run_id])
    const successor = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'running' })
    const entity = (await ownerPool().query<{ legal_entity_id: string }>('SELECT legal_entity_id FROM payroll_run WHERE id=$1', [audit.run_id])).rows[0]!
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await releaseProvisionalAdvancePostings(client, successor.id, entity.legal_entity_id)
      const pointer = (await client.query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1', [advance.id])).rows[0]!
      expect(pointer.posted_payslip_line_id).toBeNull()
      const ledger = (await client.query("SELECT payroll_run_id,status FROM person_month_deduction WHERE person_id=$1 AND line_type='advance_repayment'", [month.person.id])).rows[0]!
      expect(ledger).toEqual({ payroll_run_id: successor.id, status: 'reserved' })
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })
})
