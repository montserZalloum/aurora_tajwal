import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedAccountingPeriodFixture, seedPayrollMonthFixture, seedPayrollRuleLayer, seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { computeRun } from '../../../src/money/payroll/run/compute.js'
import { drainClassificationRequests, sweepClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import { recheckQueueItems } from '../../../src/operations/attendance/queues/auto-close.js'
import { computeDailySheetReadiness } from '../../../src/operations/attendance/daily-sheet-readiness.js'
import { detectRosterMismatchesForPeriods } from '../../../src/operations/attendance/grid/roster-mismatch-trigger.js'

describe('G-27 · payroll transaction boundaries and concurrency', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  async function world() {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const actor = await app.asStaff()
    return { month, period, ...actor }
  }

  it('concurrent identical keys compute once; concurrent worker replay creates no extra slips or lines', async () => {
    const { agent, period, userAccountId } = await world()
    const body = { accounting_period_id: period.id, version_kind: 'audit' }
    const replies = await Promise.all([1, 2, 3].map(() => agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-same-key').send(body)))
    expect(replies.map(r => r.status)).toEqual([201, 201, 201])
    expect(new Set(replies.map(r => r.body.run_id)).size).toBe(1)
    const runId = replies[0]!.body.run_id as string
    const counts = async () => (await ownerPool().query(`SELECT (SELECT count(*) FROM payslip WHERE payroll_run_id=$1)::int AS slips, (SELECT count(*) FROM payslip_line WHERE payslip_id IN (SELECT id FROM payslip WHERE payroll_run_id=$1))::int AS lines`, [runId])).rows[0]
    const before = await counts()
    expect(before.slips).toBe(1)
    expect(before.lines).toBeGreaterThan(0)
    await Promise.all([1, 2].map(() => computeRun(runId, { actorId: userAccountId, actorRole: 'payroll', realm: 'staff', requestId: 'gx-worker-replay' })))
    expect(await counts()).toEqual(before)
    expect((await ownerPool().query('SELECT count(*)::int AS n FROM payroll_run WHERE accounting_period_id=$1', [period.id])).rows[0].n).toBe(1)
  })

  it.each(['existing period', 'new period'] as const)('different concurrent keys allocate distinct version slots (%s)', async kind => {
    const { agent, period, month } = await world()
    const body = kind === 'existing period'
      ? { accounting_period_id: period.id, version_kind: 'audit' }
      : { department_id: month.department.id, year_month: '2026-06', version_kind: 'audit' }
    const bodies = kind === 'existing period'
      ? [body, { department_id: month.department.id, year_month: month.period, version_kind: 'audit' }, body]
      : [body, body, body]
    const replies = await Promise.all(bodies.map((input, n) => agent.post('/api/payroll/runs').set('Idempotency-Key', `gx-${kind}-${n}`).send(input)))
    expect(replies.map(r => ({ status: r.status, error: r.body.error }))).toEqual([1, 2, 3].map(() => ({ status: 201, error: undefined })))
    const rows = await ownerPool().query(`SELECT r.sequence FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=$1 AND ap.year_month=$2 ORDER BY r.sequence`, [month.department.id, kind === 'existing period' ? month.period : '2026-06'])
    expect(rows.rows.map(r => r.sequence)).toEqual([1, 2, 3])
  })

  it.each(['manual', 'sweep'])('runs another department with %s classification, queue sweep and readiness', async source => {
    const { agent, period, month } = await world()
    const other = await seedAccountingPeriodFixture({ departmentId: month.org.closedDepartmentId, yearMonth: month.period })
    await ownerPool().query(`INSERT INTO classification_request (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds, source_ref, source_refs) SELECT 'GX-LOCK-REQUEST', legal_entity_id, 'department', department_id, year_month, $2, ARRAY[$2]::text[], 'gx-lock', ARRAY['gx-lock'] FROM accounting_period WHERE id=$1`, [period.id, source])
    const { rows: [target] } = await ownerPool().query(`SELECT legal_entity_id FROM accounting_period WHERE id=$1`, [period.id])
    const [first, second] = await Promise.all([
      agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-workers-first').send({ accounting_period_id: period.id, version_kind: 'audit' }),
      agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-workers-second').send({ accounting_period_id: other.id, version_kind: 'audit' }),
      drainClassificationRequests(),
      sweepClassificationRequests(),
      detectRosterMismatchesForPeriods(target.legal_entity_id, [month.period], '2026-06-01'),
      recheckQueueItems({ legalEntityId: target.legal_entity_id, period: month.period }),
      computeDailySheetReadiness(ownerPool(), { legalEntityId: target.legal_entity_id, departmentId: month.department.id, siteId: month.org.siteId, date: '2026-05-04' }),
    ])
    expect(first!.status, first!.text).toBe(201)
    expect(second!.status, second!.text).toBe(201)
    expect((await ownerPool().query(`SELECT status FROM classification_request WHERE id='GX-LOCK-REQUEST'`)).rows[0].status).toBe('complete')
  })

  it.each(['40P01', '40001'])('a compute abort (%s) rolls back money and permits the same HTTP key to retry', async sqlstate => {
    const { agent, period, month } = await world()
    const advance = await seedAdvanceFixture({ personId: month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-LOCK-ADVANCE', channel: 'cash', installments: [{ sequence: 1, duePeriod: month.period, amount: '100.0000' }] })
    const body = { accounting_period_id: period.id, version_kind: 'payment' }
    await ownerPool().query(`CREATE OR REPLACE FUNCTION gx_abort_compute() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'G-27 injected transaction abort' USING ERRCODE='${sqlstate}'; END $$; CREATE TRIGGER gx_abort_compute BEFORE INSERT ON payslip_line FOR EACH ROW EXECUTE FUNCTION gx_abort_compute()`)
    let response
    try {
      response = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-abort-retry').send(body)
    } finally {
      await ownerPool().query('DROP TRIGGER gx_abort_compute ON payslip_line; DROP FUNCTION gx_abort_compute()')
    }
    expect((await ownerPool().query('SELECT count(*)::int AS n FROM payslip')).rows[0].n).toBe(0)
    expect((await ownerPool().query('SELECT count(*)::int AS n FROM payslip_line')).rows[0].n).toBe(0)
    expect((await ownerPool().query('SELECT posted_payslip_line_id FROM advance_installment WHERE advance_id=$1', [advance.id])).rows[0].posted_payslip_line_id).toBeNull()
    expect((await ownerPool().query(`SELECT status FROM payroll_run WHERE accounting_period_id=$1`, [period.id])).rows).toEqual([{ status: 'failed' }])
    const retry = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-abort-retry').send(body)
    expect(retry.status, retry.text).toBe(201)
    const replay = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-abort-retry').send(body)
    expect(replay.body).toEqual(retry.body)
    expect((await ownerPool().query('SELECT count(*)::int AS n FROM payslip WHERE payroll_run_id=$1', [retry.body.run_id])).rows[0].n).toBe(1)
    const posted = (await ownerPool().query(`SELECT l.exact_amount::text FROM advance_installment ai JOIN payslip_line l ON l.id=ai.posted_payslip_line_id WHERE ai.advance_id=$1`, [advance.id])).rows
    expect(posted).toHaveLength(1)
    expect(posted[0].exact_amount).toMatch(/^100\.0+$/)
    expect(response!.status, response!.text).toBe(503)
    expect(response!.body.details.retryable).toBe(true)
  })

  it.each(['40P01', '40001'])('a start transaction abort (%s) leaves no run, classification or snapshot', async sqlstate => {
    const { agent, period } = await world()
    const counts = async () => (await ownerPool().query(`SELECT (SELECT count(*) FROM payroll_run)::int AS runs, (SELECT count(*) FROM classification_run)::int AS classifications, (SELECT count(*) FROM payroll_input_snapshot)::int AS snapshots, (SELECT count(*) FROM resolution_trace)::int AS traces, (SELECT count(*) FROM audit_event)::int AS audits`)).rows[0]
    const before = await counts()
    await ownerPool().query(`CREATE OR REPLACE FUNCTION gx_abort_start() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'G-27 injected start abort' USING ERRCODE='${sqlstate}'; END $$; CREATE TRIGGER gx_abort_start BEFORE INSERT ON payroll_input_snapshot FOR EACH ROW EXECUTE FUNCTION gx_abort_start()`)
    let response
    try {
      response = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-start-abort').send({ accounting_period_id: period.id, version_kind: 'audit' })
    } finally {
      await ownerPool().query('DROP TRIGGER gx_abort_start ON payroll_input_snapshot; DROP FUNCTION gx_abort_start()')
    }
    expect(await counts()).toEqual(before)
    expect(response!.status, response!.text).toBe(503)
    expect(response!.body.details).toEqual({ retryable: true })
    const retry = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-start-abort').send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(retry.status, retry.text).toBe(201)
    expect((await ownerPool().query('SELECT sequence FROM payroll_run')).rows).toEqual([{ sequence: 1 }])
  })
})
