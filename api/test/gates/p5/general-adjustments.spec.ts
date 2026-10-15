import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import { seedAccountingPeriodFixture, seedPayrollMonthFixture, seedPayrollRuleLayer, seedPayrollRunFixture, seedPayslipFixture, seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const CTX = { actorId: 'gx-adj-run', actorRole: 'payroll_accountant', realm: 'staff' as const, requestId: 'gx-adj-run' }
describe('G-19/G-20/G-49 · general employee adjustments and provisional recovery', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  async function world(periodRef = '2026-05', payRate = '290.0000') {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: periodRef, attendanceType: 'شهري', payRateKind: 'monthly', payRate, ssEnrolled: false, hoursPerDay: 8, restWeekdays: [5], approvalState: 'unsigned' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: periodRef, status: 'open' })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: periodRef })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const maker = await app.asStaffWith(['payroll.settlement_component.write'])
    const checker = await app.asStaffWith(['payroll.settlement_component.write', 'payroll.override.approve', 'payroll.payslip.read', 'payroll.run.read'])
    const run = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'audit' }, CTX)
    const { rows: [slip] } = await ownerPool().query<{ id: string }>('SELECT id FROM payslip WHERE payroll_run_id=$1 AND person_id=$2', [run.run_id, month.person.id])
    const body = { payslip_id: slip!.id, settlement_category_id: lookups.settlementCategoryIds[1]!, amount: '-102.0000', target_period: periodRef, reason: 'تصحيح مالي لمرة واحدة' }
    return { month, period, maker, checker, run, slip: slip!, body, positive: lookups.settlementCategoryIds[0]! }
  }
  async function net(slipId: string) {
    return (await ownerPool().query<{ net: string }>('SELECT net::text FROM payslip WHERE id=$1', [slipId])).rows[0]!.net
  }
  async function amounts(runId: string, personId: string, type = 'settlement_component') {
    return (await ownerPool().query<{ id: string; amount: string; net: string }>(`SELECT l.id,l.amount::text,p.net::text FROM payslip p JOIN payslip_line l ON l.payslip_id=p.id WHERE p.payroll_run_id=$1 AND p.person_id=$2 AND l.line_type=$3 ORDER BY l.sequence`, [runId, personId, type])).rows
  }
  async function taxableBase(runId: string, personId: string): Promise<string> {
    const { rows } = await ownerPool().query<{
      steps: Array<{ label: string; value: string }>
    }>(
      `SELECT t.steps
         FROM payslip p
         JOIN payslip_line l ON l.payslip_id = p.id AND l.line_type = 'income_tax'
         JOIN resolution_trace t ON t.id = l.trace_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2`,
      [runId, personId],
    )
    const base = rows[0]?.steps.find((step) => step.label === 'taxable_base')?.value
    if (base === undefined) throw new Error(`no income-tax taxable_base trace for ${personId} in ${runId}`)
    return base
  }
  async function propose(w: Awaited<ReturnType<typeof world>>, body = w.body) {
    const response = await w.maker.agent.post('/api/settlement-components').send(body)
    expect(response.status, response.text).toBe(201)
    return String(response.body.id)
  }
  async function approve(w: Awaited<ReturnType<typeof world>>, id: string) {
    const response = await w.checker.agent.post(`/api/settlement-components/${id}/approve`).send({ reason: 'اعتماد التصحيح المالي' })
    expect(response.status, response.text).toBe(201)
  }

  it.each([['negative', '-102.0000', '188.0000'], ['positive', '21.7500', '311.7500']])('%s applies only after a separate approval', async (sign, amount, expected) => {
    const w = await world()
    const id = await propose(w, { ...w.body, amount, settlement_category_id: sign === 'positive' ? w.positive : w.body.settlement_category_id })
    expect(await net(w.slip.id), 'a proposed adjustment cannot change pay').toBe('290.0000')
    await approve(w, id)
    expect(await net(w.slip.id)).toBe(expected)
    expect(await amounts(w.run.run_id, w.month.person.id)).toHaveLength(1)
  })

  it('G-79 · tax includes approved positive and negative components and excludes a pending component', async () => {
    const w = await world('2026-05', '1500.0000')
    const positiveId = await propose(w, {
      ...w.body,
      amount: '50.0000',
      settlement_category_id: w.positive,
    })
    const negativeId = await propose(w, { ...w.body, amount: '-25.0000' })
    await propose(w, {
      ...w.body,
      amount: '20.0000',
      settlement_category_id: w.positive,
    })
    await approve(w, positiveId)
    await approve(w, negativeId)

    const { rows: definitions } = await ownerPool().query<{ line_types_included: string[] }>(
      `SELECT line_types_included FROM taxable_base_definition
        WHERE legal_entity_id = $1 AND valid_from <= '2026-05-31'::date
          AND (valid_to IS NULL OR valid_to > '2026-05-31'::date)
        ORDER BY valid_from DESC LIMIT 1`,
      [w.month.org.legalEntityId],
    )
    expect(definitions[0]?.line_types_included).toContain('settlement_component')
    expect(await taxableBase(w.run.run_id, w.month.person.id)).toBe('1500.0000')

    const next = await createPayrollRunService().start(
      { accounting_period_id: w.period.id, version_kind: 'audit' },
      CTX,
    )
    const { rows: components } = await ownerPool().query<{
      amount: string
      payable: boolean
      adjustment_status: string
    }>(
      `SELECT l.amount::text AS amount, l.payable, l.adjustment_status
         FROM payslip p JOIN payslip_line l ON l.payslip_id = p.id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'settlement_component'
        ORDER BY l.sequence`,
      [next.run_id, w.month.person.id],
    )
    expect(components).toHaveLength(3)
    expect(components.filter((line) => line.payable).map((line) => line.amount).toSorted()).toEqual([
      '-25.0000',
      '50.0000',
    ])
    const pending = components.filter((line) => !line.payable)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.adjustment_status).not.toBe('approved')
    expect(await taxableBase(next.run_id, w.month.person.id)).toBe('1525.0000')
  })

  it('requires a trimmed reason, matching period and approval permission, and refuses self approval', async () => {
    const w = await world()
    for (const reason of ['', '   ', '\n\t ']) {
      const response = await w.maker.agent.post('/api/settlement-components').send({ ...w.body, reason })
      expect(response.status, response.text).toBe(422)
    }
    expect((await w.maker.agent.post('/api/settlement-components').send({ ...w.body, target_period: '2026-06' })).status).toBe(422)
    const id = await propose(w)
    expect((await w.maker.agent.post(`/api/settlement-components/${id}/approve`).send({ reason: 'اعتماد' })).status).toBe(403)
    const self = await w.checker.agent.post('/api/settlement-components').send(w.body)
    expect(self.status).toBe(201)
    expect((await w.checker.agent.post(`/api/settlement-components/${self.body.id}/approve`).send({ reason: 'اعتماد' })).body.code).toBe('SameActor')
    expect((await w.checker.agent.post(`/api/settlement-components/${id}/approve`).send({ reason: '   ' })).status).toBe(422)
  })

  it('edits need renewed approval; create/edit/approve/cancel have actors, before/after and reasons', async () => {
    const w = await world()
    const id = await propose(w)
    await approve(w, id)
    const { payslip_id: _, ...edit } = { ...w.body, amount: '-40.0000', reason: 'تصحيح مبلغ الخصم' }
    expect((await w.maker.agent.put(`/api/settlement-components/${id}`).send(edit)).status).toBe(200)
    expect(await net(w.slip.id), 'old approved amount remains until the edit is approved').toBe('188.0000')
    await approve(w, id)
    expect(await net(w.slip.id)).toBe('250.0000')
    const cancelled = await w.checker.agent.post(`/api/settlement-components/${id}/cancel`).send({ reason: 'إلغاء التصحيح المالي' })
    expect(cancelled.status, cancelled.text).toBe(201)
    expect(await net(w.slip.id)).toBe('290.0000')
    const { rows } = await ownerPool().query('SELECT action,actor_id,before,after,reason FROM audit_event WHERE entity_type=$1 AND entity_id=$2 ORDER BY at,id', ['payslip_line', id])
    expect(rows.map(r => r.action)).toEqual(['create', 'approve', 'update', 'approve', 'void'])
    expect(rows.every(r => r.actor_id && r.after && r.reason.trim().length >= 3)).toBe(true)
    expect(rows.slice(1).every(r => r.before)).toBe(true)
    expect(rows[2]!.before.amount).toBe('-102.0000')
    expect(rows[2]!.after.adjustment_request.amount).toBe('-40.0000')
  })

  it('P-11/P-12 cannot freeze payment with a pending adjustment', async () => {
    const w = await world()
    const payment = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
    const { rows: [slip] } = await ownerPool().query('SELECT id FROM payslip WHERE payroll_run_id=$1 AND person_id=$2', [payment.run_id, w.month.person.id])
    await propose(w, { ...w.body, payslip_id: slip!.id })
    const operator = await app.asStaff()
    const refused = await operator.agent.post(`/api/payroll/runs/${payment.run_id}/freeze`).send({ reason: 'اعتماد النسخة النهائية' })
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.details.pending_adjustments).toBe(1)
  })

  it('refuses an adjustment while a replacement run is computing', async () => {
    const w = await world()
    await seedPayrollRunFixture({ accountingPeriodId: w.period.id, versionKind: 'audit', sequence: 2, status: 'running' })
    const response = await w.maker.agent.post('/api/settlement-components').send(w.body)
    expect(response.status, response.text).toBe(409)
    expect(await net(w.slip.id)).toBe('290.0000')
  })

  it('audit → post_audit → payment → payment retains exactly one −102 and readable immutable histories', async () => {
    const w = await world()
    await approve(w, await propose(w))
    const ids = [w.run.run_id]
    for (const version_kind of ['post_audit', 'payment', 'payment'] as const) {
      ids.push((await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind }, CTX)).run_id)
    }
    const lineIds = []
    for (const runId of ids) {
      const rows = await amounts(runId, w.month.person.id)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ amount: '-102.0000', net: '188.0000' })
      lineIds.push(rows[0]!.id)
      const read = await w.checker.agent.get(`/api/payslips/${(await ownerPool().query('SELECT id FROM payslip WHERE payroll_run_id=$1 AND person_id=$2', [runId, w.month.person.id])).rows[0]!.id}`)
      expect(read.status, read.text).toBe(200)
    }
    expect(new Set(lineIds).size).toBe(4)
    const diff = await w.checker.agent.get(`/api/payroll/runs/${ids[0]}/diff/${ids[3]}`)
    expect(diff.status, diff.text).toBe(200)
    expect(diff.body.totals.delta).toBe('0.0000')
    const history = await w.checker.agent.get(`/api/payroll/runs/${ids[0]}/payslips`)
    expect(history.status, history.text).toBe(200)
    expect((await w.maker.agent.put(`/api/settlement-components/${lineIds[0]}`).send({ ...w.body, payslip_id: undefined })).status).toBe(409)
  })

  it('skips failed and empty halted slips, but uses a computed halted slip', async () => {
    const w = await world()
    await approve(w, await propose(w))
    const failed = await seedPayrollRunFixture({ accountingPeriodId: w.period.id, versionKind: 'audit', sequence: 2, status: 'failed' })
    await seedPayslipFixture({ payrollRunId: failed.id, personId: w.month.person.id, contractId: w.month.contract.id, periodRef: '2026-05', gross: '999.0000', deductions: '0.0000', net: '999.0000', lines: [{ lineType: 'basic', exactAmount: '999.0000' }] })
    const halted = await seedPayrollRunFixture({ accountingPeriodId: w.period.id, versionKind: 'audit', sequence: 3, status: 'halted' })
    await seedPayslipFixture({ payrollRunId: halted.id, personId: w.month.person.id, contractId: w.month.contract.id, periodRef: '2026-05', gross: '0.0000', deductions: '0.0000', net: '0.0000', status: 'halted', haltReason: 'negative_net', lines: [] })
    const replacement = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'audit' }, CTX)
    expect(await amounts(replacement.run_id, w.month.person.id)).toHaveLength(1)
    expect((await amounts(replacement.run_id, w.month.person.id))[0]!.net).toBe('188.0000')
    await ownerPool().query("UPDATE payroll_run SET status='halted' WHERE id=$1", [replacement.run_id])
    const next = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'audit' }, CTX)
    expect((await amounts(next.run_id, w.month.person.id))[0]).toMatchObject({ amount: '-102.0000', net: '188.0000' })
  })

  it('pending proposals survive a recompute; cancellation is carried without resurrecting the amount', async () => {
    const w = await world()
    const id = await propose(w)
    const next = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'audit' }, CTX)
    const rows = await amounts(next.run_id, w.month.person.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ amount: '0.0000', net: '290.0000' })
    expect((await w.checker.agent.post(`/api/settlement-components/${id}/approve`).send({ reason: 'اعتماد' })).status).toBe(409)
    await approve(w, rows[0]!.id)
    expect((await amounts(next.run_id, w.month.person.id))[0]!.net).toBe('188.0000')
    expect((await w.maker.agent.post(`/api/settlement-components/${rows[0]!.id}/cancel`).send({ reason: 'إلغاء خصم اختبار' })).status).toBe(201)
    const final = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'audit' }, CTX)
    expect((await amounts(final.run_id, w.month.person.id))[0]).toMatchObject({ amount: '0.0000', net: '290.0000' })
  })

  it('refuses API edits after close; a correction targets a later OPEN period', async () => {
    const w = await world()
    const id = await propose(w)
    await approve(w, id)
    await ownerPool().query("UPDATE accounting_period SET status='closed', approved_by=$2, closed_at=now() WHERE id=$1", [w.period.id, w.checker.userAccountId])
    const { payslip_id: _, ...body } = w.body
    expect((await w.maker.agent.put(`/api/settlement-components/${id}`).send(body)).status).toBe(409)
    expect((await w.maker.agent.post('/api/settlement-components').send(w.body)).status).toBe(409)
    expect((await w.checker.agent.post(`/api/settlement-components/${id}/cancel`).send({ reason: 'إلغاء' })).status).toBe(409)
    const later = await seedAccountingPeriodFixture({ departmentId: w.month.department.id, yearMonth: '2026-06', status: 'open' })
    const laterRun = await seedPayrollRunFixture({ accountingPeriodId: later.id, versionKind: 'payment', status: 'completed' })
    const laterSlip = await seedPayslipFixture({ payrollRunId: laterRun.id, personId: w.month.person.id, contractId: w.month.contract.id, periodRef: '2026-06', gross: '290.0000', deductions: '0.0000', net: '290.0000', lines: [{ lineType: 'basic', exactAmount: '290.0000' }] })
    const correction = await propose(w, { ...w.body, payslip_id: laterSlip.id, target_period: '2026-06', amount: '102.0000', settlement_category_id: w.positive, reason: 'تصحيح خصم الشهر المغلق في الشهر اللاحق' })
    await approve(w, correction)
    expect(await net(laterSlip.id)).toBe('392.0000')
    expect(await net(w.slip.id)).toBe('188.0000')
  })

  it.each(['completed', 'halted', 'interrupted_by_failed'] as const)('G-49 · an instalment posted on a %s payment run is re-owned by the completed recompute', async (status) => {
    const w = await world()
    const advance = await seedAdvanceFixture({ personId: w.month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: `GX-${status}`, channel: 'bank', installments: [{ sequence: 1, duePeriod: '2026-05', amount: '100.0000' }] })
    const first = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
    const before = await amounts(first.run_id, w.month.person.id, 'advance_repayment')
    expect(before).toHaveLength(1)
    if (status === 'halted') {
      await ownerPool().query("UPDATE payroll_run SET status='halted' WHERE id=$1", [first.run_id])
      await ownerPool().query("UPDATE payslip SET status='halted', halt_reason='negative_net' WHERE payroll_run_id=$1", [first.run_id])
    }
    if (status === 'interrupted_by_failed') {
      await seedPayrollRunFixture({ accountingPeriodId: w.period.id, versionKind: 'payment', sequence: 2, status: 'failed' })
    }
    for (let i = 0; i < 2; i++) {
      const next = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
      const lines = await amounts(next.run_id, w.month.person.id, 'advance_repayment')
      expect(lines).toHaveLength(1)
      expect(lines[0]).toMatchObject({ amount: '100.0000', net: '190.0000' })
      const { rows: [pointer] } = await ownerPool().query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1 AND sequence=1', [advance.id])
      expect(pointer!.posted_payslip_line_id).toBe(lines[0]!.id)
    }
    expect(await amounts(first.run_id, w.month.person.id, 'advance_repayment')).toEqual(before)
  })

  it('G-49 · recovery has exactly one effect through audit → post_audit → payment', async () => {
    const w = await world()
    const advance = await seedAdvanceFixture({ personId: w.month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-CROSS-KIND', channel: 'bank', installments: [{ sequence: 1, duePeriod: '2026-05', amount: '100.0000' }] })
    const ids: string[] = []
    for (const version_kind of ['audit', 'post_audit', 'payment'] as const) {
      const run = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind }, CTX)
      ids.push(run.run_id)
      const lines = await amounts(run.run_id, w.month.person.id, 'advance_repayment')
      expect(lines, version_kind).toHaveLength(1)
      expect(lines[0]).toMatchObject({ amount: '100.0000', net: '190.0000' })
      const { rows: [pointer] } = await ownerPool().query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1 AND sequence=1', [advance.id])
      expect(pointer!.posted_payslip_line_id).toBe(lines[0]!.id)
    }
    for (const id of ids) expect(await amounts(id, w.month.person.id, 'advance_repayment')).toHaveLength(1)
  })

  it('G-49 · a frozen PAYMENT is a boundary and its paid instalment is never released', async () => {
    const w = await world()
    const advance = await seedAdvanceFixture({ personId: w.month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-CLOSED', channel: 'bank', installments: [{ sequence: 1, duePeriod: '2026-05', amount: '100.0000' }] })
    const paid = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
    const [line] = await amounts(paid.run_id, w.month.person.id, 'advance_repayment')
    await ownerPool().query("UPDATE payroll_run SET status='frozen',frozen=true WHERE id=$1", [paid.run_id])
    const next = await createPayrollRunService().start({ accounting_period_id: w.period.id, version_kind: 'payment' }, CTX)
    expect(await amounts(next.run_id, w.month.person.id, 'advance_repayment')).toEqual([])
    const { rows: [pointer] } = await ownerPool().query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1', [advance.id])
    expect(pointer!.posted_payslip_line_id).toBe(line!.id)
    expect((await amounts(paid.run_id, w.month.person.id, 'advance_repayment'))[0]!.net).toBe('190.0000')
  })
})
