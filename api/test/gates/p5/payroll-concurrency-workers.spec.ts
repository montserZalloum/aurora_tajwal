import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedAccountingPeriodFixture, seedAdvanceFixture, seedPayCycleFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { allowedPermissions } from '../../authz/matrix.js'
import * as payrollCompute from '../../../src/money/payroll/run/compute.js'

describe('G-27 · shared subjects, sign and actual PostgreSQL deadlock victim', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it.each([true, false])('overlapping departments for the same person complete (prior classification: %s)', async classify => {
    await seedPayrollRuleLayer()
    const first = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify, approvalState: 'unsigned' })
    const second = await seedPayrollMonthFixture({ period: first.period, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', personId: first.person.id, org: first.org, departmentId: first.org.closedDepartmentId, jobTitleId: first.lookups.jobTitleIds[1], classify, approvalState: 'unsigned' })
    const a = await seedAccountingPeriodFixture({ departmentId: first.department.id, yearMonth: first.period })
    const b = await seedAccountingPeriodFixture({ departmentId: second.department.id, yearMonth: second.period })
    const { agent } = await app.asStaff()
    for (let round = 0; round < 3; round++) {
      const replies = await Promise.all([a, b].map(p => agent.post('/api/payroll/runs').set('Idempotency-Key', `gx-shared-${round}-${p.id}`).send({ accounting_period_id: p.id, version_kind: 'audit' })))
      expect(replies.map(r => r.status), replies.map(r => r.text).join('\n')).toEqual([201, 201])
    }
    expect((await ownerPool().query('SELECT count(*)::int AS n FROM payroll_run')).rows[0].n).toBe(6)
    expect((await ownerPool().query(`SELECT person_id,entry_date,count(*) FROM person_day_classification WHERE superseded_at IS NULL GROUP BY 1,2 HAVING count(*)>1`)).rows).toEqual([])
  })

  it('a fresh sign and its targeted classification drain can race a payroll start safely', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', approvalState: 'unsigned' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const chain = await seedChainFixture({ scopeKind: 'client', scopeRef: month.org.clientId, clientApprovalEnabled: false, stations: [{ sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' }, { sequence: 2, stationKind: 'hr', roleCode: 'hr' }] })
    const { rows: [entity] } = await ownerPool().query('SELECT legal_entity_id FROM accounting_period WHERE id=$1', [period.id])
    const signer = await seedUser({ login: 'gx-sign-supervisor', realm: 'staff', roles: [{ code: 'site_supervisor', permissions: allowedPermissions('site_supervisor') }], scopes: [{ kind: 'legal_entity', ref: entity.legal_entity_id }, { kind: 'site', ref: month.org.siteId }, { kind: 'department', ref: month.department.id }] })
    const supervisor = await app.as(signer.id)
    const sheet = await seedDailySheetFixture({ departmentId: month.department.id, siteId: month.org.siteId, sheetDate: '2026-05-04' })
    await ownerPool().query(`INSERT INTO classification_request (id,legal_entity_id,scope_kind,scope_ref,period,source_kind,source_kinds,source_ref,source_refs) VALUES ('GX-SIGN-REQUEST',$1,'department',$2,$3,'manual',ARRAY['manual'],'gx-sign',ARRAY['gx-sign'])`, [entity.legal_entity_id, month.department.id, month.period])
    const { agent } = await app.asStaff()
    const sign = () => supervisor.post(`/api/daily-sheets/${sheet.id}/sign`).set('Idempotency-Key', 'gx-fresh-sign').send({ signed_by: null, note: null, route: [chain.stations[1]!.id] })
    const [payroll, signed] = await Promise.all([agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-sign-payroll').send({ accounting_period_id: period.id, version_kind: 'audit' }), sign()])
    expect(payroll.status, payroll.text).toBe(201)
    if (signed.status === 409) {
      expect(signed.body.code).toBe('DailySheetNotReady')
      const retried = await sign()
      expect(retried.status, retried.text).toBe(200)
    } else expect(signed.status, signed.text).toBe(200)
    const readiness = await supervisor.get(`/api/daily-sheets/readiness?department_id=${month.department.id}&date=2026-05-04`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.ready).toBe(true)
  })

  it.each([
    ['concurrent', 'period'], ['concurrent', 'cycle'],
    ['queued in order', 'period'], ['queued latest first', 'period'],
  ] as const)('concurrent payment versions reserve one advance instalment, with no double posting (%s, %s)', async (order, kind) => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const cycle = kind === 'cycle' ? await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-05-01', periodEnd: '2026-05-31',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct', personalDailyRate: '40.0000' }],
    }) : undefined
    const subject = cycle ? { pay_cycle_id: cycle.id } : { accounting_period_id: period.id }
    const advance = await seedAdvanceFixture({ personId: month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-CONCURRENT-PAYMENT', channel: 'cash', installments: [{ sequence: 1, duePeriod: month.period, amount: '100.0000' }] })
    const { agent } = await app.asStaff()
    // Hold the actual compute calls AFTER their start transactions commit. This forces
    // the queued-successor gap and exercises real compute in both completion orders.
    const compute = payrollCompute.computeRun
    const gates = new Map<string, () => void>()
    const finished = new Set<string>()
    const held = order === 'concurrent' ? undefined : vi.spyOn(payrollCompute, 'computeRun').mockImplementation(async (...args) => {
      await new Promise<void>(resolve => gates.set(args[0], resolve))
      await compute(...args)
      finished.add(args[0])
    })
    const requests = [1, 2, 3].map(n => agent.post('/api/payroll/runs').set('Idempotency-Key', `gx-payment-${n}`).send({ ...subject, version_kind: 'payment' }).then(r => r))
    let replies
    try {
      if (held) {
        await vi.waitFor(() => expect(gates.size).toBe(3), { timeout: 10_000 })
        const { rows: queued } = await ownerPool().query('SELECT id FROM payroll_run ORDER BY sequence')
        if (order === 'queued latest first') {
          // started_at defaults to transaction-start now(), which can precede a
          // different transaction that wins the subject lock and an earlier slot.
          // Pin that inversion so a late job must respect the version sequence.
          await ownerPool().query(`UPDATE payroll_run SET started_at =
            (SELECT started_at + interval '1 millisecond' FROM payroll_run WHERE sequence=3)
            WHERE sequence=2`)
          queued.reverse()
        }
        for (const run of queued) {
          gates.get(run.id)!()
          await vi.waitFor(() => expect(finished.has(run.id)).toBe(true), { timeout: 10_000 })
        }
      }
      replies = await Promise.all(requests)
    } finally {
      for (const release of gates.values()) release()
      held?.mockRestore()
    }
    expect(replies.map(r => r.status), replies.map(r => r.text).join('\n')).toEqual([201, 201, 201])
    const { rows: postings } = await ownerPool().query(`SELECT ai.sequence,l.exact_amount::numeric(18,4)::text AS amount FROM advance_installment ai JOIN payslip_line l ON l.id=ai.posted_payslip_line_id WHERE ai.advance_id=$1`, [advance.id])
    expect(postings).toEqual([{ sequence: 1, amount: '100.0000' }])
    const { rows: owners } = await ownerPool().query(`SELECT r.sequence, d.status,
      d.payroll_run_id = r.id AS ledger_matches, d.payslip_line_id = l.id AS line_matches
      FROM advance_installment ai JOIN payslip_line l ON l.id=ai.posted_payslip_line_id
      JOIN payslip p ON p.id=l.payslip_id JOIN payroll_run r ON r.id=p.payroll_run_id
      JOIN person_month_deduction d ON d.person_id=p.person_id AND d.year_month=p.period_ref
        AND d.line_type='advance_repayment' AND d.legal_entity_id=p.legal_entity_id
      WHERE ai.advance_id=$1`, [advance.id])
    const { rows: versions } = await ownerPool().query('SELECT sequence, started_at, id FROM payroll_run ORDER BY sequence')
    expect(owners, JSON.stringify(versions)).toEqual([{ sequence: 3, status: 'posted', ledger_matches: true, line_matches: true }])
    expect((await ownerPool().query('SELECT sequence, status FROM payroll_run ORDER BY sequence')).rows)
      .toEqual([1, 2, 3].map(sequence => ({ sequence, status: 'completed' })))
    const { rows: duplicates } = await ownerPool().query(`SELECT payroll_run_id,employment_contract_id,period_ref,count(*) FROM payslip GROUP BY 1,2,3 HAVING count(*)>1`)
    expect(duplicates).toEqual([])
  })

  it('start releases every cross-kind provisional owner regardless of transaction timestamp order', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const advance = await seedAdvanceFixture({ personId: month.person.id, requestedAmount: '100.0000', approvedAmount: '100.0000', status: 'disbursed', voucherNo: 'GX-CROSS-KIND-ORDER', channel: 'cash', installments: [{ sequence: 1, duePeriod: month.period, amount: '100.0000' }] })
    const { agent } = await app.asStaff()
    const audit = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-cross-kind-audit').send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(audit.status, audit.text).toBe(201)
    // Pin the ordering skew while retaining a real provisional posting and no
    // frozen PAYMENT boundary. G-49 start must release ALL prior owners in scope.
    await ownerPool().query("UPDATE payroll_run SET started_at=now()+interval '1 minute' WHERE id=$1", [audit.body.run_id])
    const payment = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-cross-kind-payment').send({ accounting_period_id: period.id, version_kind: 'payment' })
    expect(payment.status, payment.text).toBe(201)
    const { rows: postings } = await ownerPool().query(`SELECT p.payroll_run_id,l.exact_amount::numeric(18,4)::text AS amount
      FROM advance_installment ai JOIN payslip_line l ON l.id=ai.posted_payslip_line_id
      JOIN payslip p ON p.id=l.payslip_id WHERE ai.advance_id=$1`, [advance.id])
    expect(postings).toEqual([{ payroll_run_id: payment.body.run_id, amount: '100.0000' }])
    expect((await ownerPool().query(`SELECT count(*)::int AS n FROM payslip_line l JOIN payslip p ON p.id=l.payslip_id
      WHERE p.payroll_run_id=$1 AND l.line_type='advance_repayment'`, [audit.body.run_id])).rows[0].n).toBe(1)
  })

  // This is fault injection, not a reproduction of F-06's unknown opposing worker.
  // Real backend waits (rather than RAISE 40P01) prove the error detail and rollback path.
  it('a real deadlock victim during compute returns 503 and rolls all money back', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const { agent } = await app.asStaff()
    const blocker = await ownerPool().connect()
    const logged = vi.spyOn(console, 'error')
    await blocker.query('BEGIN')
    await blocker.query("SET LOCAL deadlock_timeout='10s'")
    await blocker.query('SELECT pg_advisory_xact_lock(27002)')
    await ownerPool().query(`CREATE FUNCTION gx_deadlock_compute() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(27001); PERFORM pg_sleep(0.3); PERFORM pg_advisory_xact_lock(27002); RETURN NEW; END $$; CREATE TRIGGER gx_deadlock_compute BEFORE INSERT ON payslip_line FOR EACH ROW EXECUTE FUNCTION gx_deadlock_compute()`)
    const payroll = agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-real-deadlock').send({ accounting_period_id: period.id, version_kind: 'audit' }).then(r => r)
    try {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        const { rows } = await ownerPool().query(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND objid=27001 AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)
        if (rows.length) break
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      const waiting = blocker.query('SELECT pg_advisory_xact_lock(27001)')
      await new Promise(resolve => setTimeout(resolve, 400))
      const { rows: graph } = await ownerPool().query(`SELECT pid,objid,mode,granted,pg_blocking_pids(pid) AS blocked_by FROM pg_locks WHERE locktype='advisory' AND objid IN (27001,27002) AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) ORDER BY pid,objid`)
      console.log('G-27 injected real deadlock graph:', JSON.stringify(graph))
      const response = await payroll
      await waiting
      const deadlock = logged.mock.calls.flat().find(value => value && typeof value === 'object' && 'code' in value && value.code === '40P01') as { detail?: string } | undefined
      expect(deadlock?.detail).toContain('waits for ExclusiveLock on advisory lock')
      if (process.env.GX_LOCK_EVIDENCE_DIR) writeFileSync(`${process.env.GX_LOCK_EVIDENCE_DIR}/injected-deadlock.json`, JSON.stringify({ graph, detail: deadlock?.detail }, null, 2))
      expect(response.status, response.text).toBe(503)
      expect(response.body.details.retryable).toBe(true)
      expect((await ownerPool().query('SELECT count(*)::int AS n FROM payslip')).rows[0].n).toBe(0)
      expect((await ownerPool().query('SELECT count(*)::int AS n FROM payslip_line')).rows[0].n).toBe(0)
      expect((await ownerPool().query('SELECT status FROM payroll_run')).rows).toEqual([{ status: 'failed' }])
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
      logged.mockRestore()
      await ownerPool().query('DROP TRIGGER gx_deadlock_compute ON payslip_line; DROP FUNCTION gx_deadlock_compute()')
    }
    const retry = await agent.post('/api/payroll/runs').set('Idempotency-Key', 'gx-real-deadlock').send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(retry.status, retry.text).toBe(201)
  })
})
