import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import { runComputeInline } from '../../../src/money/payroll/run/compute.js'
import { readPayrollAllowanceFingerprint, readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import { assertPayrollRunAllowanceFresh, markPayrollRunsForInputChange } from '../../../src/money/payroll/run/freshness.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction, type Tx } from '../../../src/platform/db/tx.js'
import { seedDisbursementFixture, seedLookupsFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedPayCycleFixture,
  seedSettlementFixture,
  seedPaymentInstructionFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const REASON = 'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل تجميد نسخة الدفع.'
const P10_CTX: WriteContext = {
  actorId: 'g82-stale-file-generator',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'g82-stale-file-generator',
}
type AgentHttpResponse = { status: number; text: string; body: Record<string, unknown> }

async function allowanceStaleAt(runId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ allowance_stale_at: Date | null }>(
    'SELECT allowance_stale_at FROM payroll_run WHERE id = $1',
    [runId],
  )
  return rows[0]?.allowance_stale_at?.toISOString() ?? null
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function txPausedAfterQuery(
  tx: Tx,
  matches: (sql: string) => boolean,
  onPause: () => void,
  resume: Promise<void>,
): Tx {
  const originalQuery = tx.query.bind(tx)
  let paused = false
  const query = (async (...args: Parameters<Tx['query']>) => {
    const queryConfig: unknown = args[0]
    const sql = typeof queryConfig === 'string'
      ? queryConfig
      : (queryConfig as { text?: string } | null)?.text ?? ''
    const result = await originalQuery(...args)
    if (!paused && matches(sql)) {
      paused = true
      onPause()
      await resume
    }
    return result
  }) as Tx['query']
  return new Proxy(tx, {
    get(target, property, receiver) {
      if (property === 'query') return query
      return Reflect.get(target, property, receiver)
    },
  })
}

async function waitUntilBlockedBy(blockerPid: number, blockedPid?: number): Promise<void> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const { rows } = await ownerPool().query<{ pid: number }>(
      `SELECT pid
         FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND pid <> $1
          AND ($2::int IS NULL OR pid = $2)
          AND wait_event_type = 'Lock'
          AND $1 = ANY(pg_blocking_pids(pid))
        LIMIT 1`,
      [blockerPid, blockedPid ?? null],
    )
    if (rows[0]) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`no database connection became blocked by backend ${blockerPid}`)
}

describe('G-82 · recurring allowance writes stale affected payroll runs', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it.each(['create', 'amend', 'end', 'void', 'effective-date'] as const)(
    'refuses to freeze a completed run after an allowance %s',
    async (change) => {
      await seedPayrollRuleLayer()
      const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
      const month = await seedPayrollMonthFixture({
        period: P5_PERIOD_MAY,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        classify: false,
        workedDays: [],
      })
      const period = await seedAccountingPeriodFixture({
        departmentId: month.department.id,
        yearMonth: P5_PERIOD_MAY,
        status: 'open',
      })
      const run = await seedPayrollRunFixture({
        versionKind: 'payment',
        accountingPeriodId: period.id,
        status: 'completed',
      })
      await seedPayslipFixture({
        payrollRunId: run.id,
        personId: month.person.id,
        contractId: month.contract.id,
        periodRef: P5_PERIOD_MAY,
        gross: '600.0000',
        deductions: '0.0000',
        net: '600.0000',
        lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '600.0000' }],
      })

      const allowance = change === 'create'
        ? null
        : await seedContractAllowanceFixture({
            contractId: month.contract.id,
            allowanceTypeId,
            scope: 'general',
            amount: '50.0000',
            validFrom: '2026-01-01',
          })

      if (change === 'create') {
        await seedContractAllowanceFixture({
          contractId: month.contract.id,
          allowanceTypeId,
          scope: 'general',
          amount: '50.0000',
          validFrom: '2026-01-01',
        })
      } else if (change === 'amend') {
        await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance!.id])
      } else if (change === 'end') {
        await ownerPool().query(
          'UPDATE contract_allowance SET valid_to = $2::date WHERE id = $1',
          [allowance!.id, '2026-05-15'],
        )
      } else if (change === 'void') {
        const { rows } = await ownerPool().query<{ computed_by: string }>(
          'SELECT computed_by FROM payroll_run WHERE id = $1',
          [run.id],
        )
        await ownerPool().query(
          `UPDATE contract_allowance
              SET voided_at = now(), voided_by = $2, void_reason = 'إدخال بدل بالخطأ'
            WHERE id = $1`,
          [allowance!.id, rows[0]!.computed_by],
        )
      } else {
        await ownerPool().query(
          'UPDATE contract_allowance SET valid_from = $2::date WHERE id = $1',
          [allowance!.id, '2026-06-01'],
        )
      }

      const { agent } = await app.asStaff()
      const frozen = await agent
        .post(`/api/payroll/runs/${run.id}/freeze`)
        .set('Idempotency-Key', `g82-freeze-${change}`)
        .send({ reason: REASON })

      expect(frozen.status, frozen.text).toBe(409)
      expect(frozen.body.code).toBe('ValidationFailed')
      expect(frozen.body.details).toMatchObject({ reason: 'payroll_run_stale_allowance' })
      expect(frozen.body.message_ar).toContain('أعد احتساب الرواتب')
    },
  )

  it('RED · a price change after payment freeze is a close blocker and preserves the frozen payslip snapshot', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.7700',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      status: 'frozen',
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '380.7700',
      deductions: '0.0000',
      net: '380.7700',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '300.7700' }],
    })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '80.0000',
      validFrom: '2026-05-01',
    })
    const before = await ownerPool().query(
      `SELECT p.id, p.gross::text, p.deductions::text, p.net::text,
              to_jsonb(p) AS payslip, COALESCE(jsonb_agg(to_jsonb(pl) ORDER BY pl.sequence)
                FILTER (WHERE pl.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM payslip p LEFT JOIN payslip_line pl ON pl.payslip_id = p.id
        WHERE p.id = $1 GROUP BY p.id`,
      [slip.id],
    )

    await ownerPool().query('UPDATE contract_allowance SET amount = 90 WHERE id = $1', [allowance.id])

    const { agent } = await app.asStaff()
    const readiness = await agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({
      latest_payment_run_id: run.id,
      state: 'input_changed_after_freeze',
      ready: false,
    })
    expect(readiness.body.workflow.reason).toBe('payroll_run_input_changed_after_freeze')
    const after = await ownerPool().query(
      `SELECT p.id, p.gross::text, p.deductions::text, p.net::text,
              to_jsonb(p) AS payslip, COALESCE(jsonb_agg(to_jsonb(pl) ORDER BY pl.sequence)
                FILTER (WHERE pl.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM payslip p LEFT JOIN payslip_line pl ON pl.payslip_id = p.id
        WHERE p.id = $1 GROUP BY p.id`,
      [slip.id],
    )
    expect(after.rows).toEqual(before.rows)
  })

  it.each(['create', 'amend', 'end', 'void'] as const)(
    'blocks propose, approve, P-12, and P-10 for a frozen payment after allowance %s',
    async (change) => {
      await seedPayrollRuleLayer()
      const lookups = await seedLookupsFixture()
      const month = await seedPayrollMonthFixture({
        period: P5_PERIOD_MAY,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        classify: false,
        workedDays: [],
      })
      const initialAllowance = change === 'create' ? null : await seedContractAllowanceFixture({
        contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
        amount: '50.0000', validFrom: '2026-05-01', validTo: '2026-07-01',
      })
      const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
      const june = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06' })
      const mayRun = await seedPayrollRunFixture({ accountingPeriodId: may.id, versionKind: 'payment', status: 'frozen' })
      const juneRun = await seedPayrollRunFixture({ accountingPeriodId: june.id, versionKind: 'payment', status: 'frozen' })
      const maySlip = await seedPayslipFixture({
        payrollRunId: mayRun.id, personId: month.person.id, contractId: month.contract.id,
        periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
      })
      const juneSlip = await seedPayslipFixture({
        payrollRunId: juneRun.id, personId: month.person.id, contractId: month.contract.id,
        periodRef: '2026-06', gross: '600.0000', deductions: '0.0000', net: '600.0000',
      })
      const lookupsAgain = await seedLookupsFixture()
      await seedDisbursementFixture({ personId: month.person.id, bankId: lookupsAgain.bankIds[0] })
      const { agent } = await app.asStaff()
      const settleSlip = async (period: string) => {
        const assembled = await agent.post('/api/settlements').send({ person_id: month.person.id, period })
        expect(assembled.status, assembled.text).toBe(201)
        const settled = await agent.post(`/api/settlements/${assembled.body.settlement.id}/settle`).send({})
        expect(settled.status, settled.text).toBe(201)
        return String(assembled.body.settlement.id)
      }
      const maySettlementId = await settleSlip('2026-05')
      const juneSettlementId = await settleSlip('2026-06')
      const files = createPaymentFileService()
      const juneFile = await files.generate({ channel: 'bank', scope: '2026-06' }, P10_CTX)
      const proposed = await agent.post(`/api/payroll/periods/${june.id}/propose-close`).send({})
      expect(proposed.status, proposed.text).toBe(200)

      if (change === 'create') {
        await seedContractAllowanceFixture({
          contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
          amount: '50.0000', validFrom: '2026-05-01', validTo: '2026-07-01',
        })
      } else if (change === 'amend') {
        await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [initialAllowance!.id])
      } else if (change === 'end') {
        await ownerPool().query('UPDATE contract_allowance SET valid_to = $2::date WHERE id = $1', [initialAllowance!.id, '2026-05-15'])
      } else {
        const { rows } = await ownerPool().query<{ computed_by: string }>('SELECT computed_by FROM payroll_run WHERE id = $1', [mayRun.id])
        await ownerPool().query(
          `UPDATE contract_allowance SET voided_at = now(), voided_by = $2, void_reason = 'إدخال بدل بالخطأ' WHERE id = $1`,
          [initialAllowance!.id, rows[0]!.computed_by],
        )
      }

      for (const runId of [mayRun.id, juneRun.id]) {
        const { rows } = await ownerPool().query<{ input_change_at: Date | null }>(
          'SELECT input_change_at FROM payroll_run WHERE id = $1', [runId],
        )
        expect(rows[0]?.input_change_at).not.toBeNull()
      }
      const propose = await agent.post(`/api/payroll/periods/${may.id}/propose-close`).send({})
      expect(propose.status, propose.text).toBe(409)
      expect(propose.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: mayRun.id })
      expect(propose.body.message_ar).toContain('إقفال الفترة')
      expect(propose.body.message_ar).not.toMatch(/P-\d+/)
      const { agent: checker } = await app.asStaff()
      const approve = await checker.post(`/api/payroll/periods/${june.id}/approve-close`).send({})
      expect(approve.status, approve.text).toBe(409)
      expect(approve.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: juneRun.id })
      expect(approve.body.message_ar).toContain('إقفال الفترة')
      expect(approve.body.message_ar).not.toMatch(/P-\d+/)

      const assemble = await agent.post('/api/settlements').send({ person_id: month.person.id, period: '2026-05' })
      expect(assemble.status, assemble.text).toBe(409)
      expect(assemble.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: mayRun.id })
      expect(assemble.body.message_ar).toContain('تجميع التسوية')
      expect(assemble.body.message_ar).not.toMatch(/P-\d+/)
      const settle = await agent.post(`/api/settlements/${maySettlementId}/settle`).send({})
      expect(settle.status, settle.text).toBe(409)
      expect(settle.body.details).toMatchObject({ reason: 'payroll_run_input_changed_after_freeze', run_id: mayRun.id })
      expect(settle.body.message_ar).toContain('تجميع التسوية')
      const generate = await files.generate({ channel: 'bank', scope: '2026-05' }, P10_CTX)
        .then(() => null, (error: unknown) => error)
      expect(generate).toMatchObject({ details: { reason: 'payroll_run_input_changed_after_freeze', run_id: mayRun.id } })
      expect(generate).toHaveProperty('messageAr')
      expect((generate as { messageAr: string }).messageAr).toContain('الصرف وتعليمات الدفع')
      expect((generate as { messageAr: string }).messageAr).not.toMatch(/P-\d+/)
      const transmit = await files.transmit(juneFile.id, P10_CTX).then(() => null, (error: unknown) => error)
      expect(transmit).toMatchObject({ details: { reason: 'payroll_run_input_changed_after_freeze', run_id: juneRun.id } })
      expect((transmit as { messageAr: string }).messageAr).toContain('الصرف وتعليمات الدفع')
      expect(maySettlementId).not.toBe(juneSettlementId)
      expect(juneSlip.id).not.toBe(maySlip.id)
    },
  )

  it('the shared input-change helper records a leave correction cause, actor, and each source event', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const { rows: contractRows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM employment_contract WHERE id = $1', [month.contract.id],
    )
    const { rows: runRows } = await ownerPool().query<{ computed_by: string }>(
      'SELECT computed_by FROM payroll_run WHERE id = $1', [run.id],
    )
    const base = {
      legalEntityId: contractRows[0]!.legal_entity_id,
      contractIds: [month.contract.id],
      from: '2026-05-01',
      to: '2026-05-31',
      actorId: runRows[0]!.computed_by,
    }
    const first = await withTransaction((tx) => markPayrollRunsForInputChange(tx, {
      ...base,
      source: { kind: 'leave_correction', id: 'LVCORR-G82-1', operation: 'correct' },
    }))
    const second = await withTransaction((tx) => markPayrollRunsForInputChange(tx, {
      ...base,
      source: { kind: 'leave_correction', id: 'LVCORR-G82-2', operation: 'correct' },
    }))

    expect(first).toEqual({ staleRunIds: [run.id], outdatedFrozenRunIds: [] })
    expect(second).toEqual(first)
    await expect(withTransaction((tx) => assertPayrollRunAllowanceFresh(tx, run.id))).rejects.toMatchObject({
      details: { reason: 'payroll_run_stale_leave_correction', run_id: run.id },
    })
    const { rows: events } = await ownerPool().query<{
      source_kind: string; source_table: string; source_id: string; operation: string; actor_id: string | null
    }>(
      `SELECT source_kind, source_table, source_id, operation, actor_id
         FROM payroll_run_input_change_event WHERE payroll_run_id = $1 ORDER BY source_id`,
      [run.id],
    )
    expect(events).toEqual([
      { source_kind: 'leave_correction', source_table: 'leave_correction', source_id: 'LVCORR-G82-1', operation: 'correct', actor_id: runRows[0]!.computed_by },
      { source_kind: 'leave_correction', source_table: 'leave_correction', source_id: 'LVCORR-G82-2', operation: 'correct', actor_id: runRows[0]!.computed_by },
    ])
  })

  it('records separate allowance updates to the same source row while keeping one frozen-run blocker', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'frozen' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })

    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])
    const first = await ownerPool().query<{ input_change_at: Date | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1', [run.id],
    )
    await ownerPool().query('UPDATE contract_allowance SET amount = 70 WHERE id = $1', [allowance.id])
    const second = await ownerPool().query<{ input_change_at: Date | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1', [run.id],
    )
    const { rows: events } = await ownerPool().query<{ source_id: string; operation: string }>(
      `SELECT source_id, operation FROM payroll_run_input_change_event
        WHERE payroll_run_id = $1 AND operation = 'UPDATE' ORDER BY recorded_at, id`,
      [run.id],
    )

    expect(first.rows[0]?.input_change_at).not.toBeNull()
    expect(second.rows[0]?.input_change_at).toEqual(first.rows[0]?.input_change_at)
    expect(events).toEqual([
      { source_id: allowance.id, operation: 'UPDATE' },
      { source_id: allowance.id, operation: 'UPDATE' },
    ])
  })

  it('does not stale payroll runs for a note-only allowance edit', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })

    await ownerPool().query('UPDATE contract_allowance SET note = $2 WHERE id = $1', [allowance.id, 'ملاحظة توضيحية فقط'])

    const { rows: runs } = await ownerPool().query<{ input_change_at: Date | null; allowance_stale_at: Date | null }>(
      'SELECT input_change_at, allowance_stale_at FROM payroll_run WHERE id = $1', [run.id],
    )
    const { rows: events } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payroll_run_input_change_event WHERE payroll_run_id = $1', [run.id],
    )
    expect(runs[0]).toEqual({ input_change_at: null, allowance_stale_at: null })
    expect(events).toEqual([])
  })

  it('resolves a cycle half by month and leaves the closed half and its close untouched', async () => {
    await seedPayrollRuleLayer()
    const lookups = await seedLookupsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status: 'open' })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'closed' })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-05-20', periodEnd: '2026-06-10',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const cycleRun = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'frozen' })
    await seedPayrollRunFixture({ accountingPeriodId: may.id, versionKind: 'payment', status: 'frozen' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
      amount: '50.0000', validFrom: '2026-05-20', validTo: '2026-06-11',
    })

    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])

    const { rows: eventRows } = await ownerPool().query<{ period_ref: string; source_table: string }>(
      `SELECT trim(period_ref) AS period_ref, source_table
         FROM payroll_run_input_change_event WHERE payroll_run_id = $1 ORDER BY period_ref`,
      [cycleRun.id],
    )
    expect(eventRows.length).toBeGreaterThan(0)
    expect(eventRows.every((row) => row.period_ref === '2026-05' && row.source_table === 'contract_allowance')).toBe(true)
    const { agent } = await app.asStaff()
    const readiness = await agent.get(`/api/payroll/periods/${may.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({
      state: 'input_changed_after_freeze',
      reason: 'payroll_run_input_changed_after_freeze',
    })
  })

  it('preserves missing_run for a cycle-only accounting month', async () => {
    await seedPayrollRuleLayer()
    const lookups = await seedLookupsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status: 'open' })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-05-01', periodEnd: '2026-05-31',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'frozen' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
      amount: '50.0000', validFrom: '2026-05-01', validTo: '2026-06-01',
    })
    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])

    const { agent } = await app.asStaff()
    const readiness = await agent.get(`/api/payroll/periods/${may.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({ state: 'missing_run', ready: false })
  })

  it('RED · recomputes a changed free-date cycle half and closes the open half successfully', async () => {
    await seedPayrollRuleLayer()
    const lookups = await seedLookupsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
    })
    const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05', status: 'open' })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'open' })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-05-01', periodEnd: '2026-05-31',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const cycleRun = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'frozen' })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
      amount: '50.0000', validFrom: '2026-05-01', validTo: '2026-06-01',
    })
    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])

    const { agent } = await app.asStaff()
    // Keep this a mixed monthly + cycle department-month. A cycle-only month retains
    // the established missing_run state above; this monthly run lets the half-specific
    // cycle blocker surface while close remains non-ready.
    const monthlyBaseline = await agent.post('/api/payroll/runs')
      .set('Idempotency-Key', 'g82-cycle-half-monthly-baseline')
      .send({ accounting_period_id: may.id, version_kind: 'payment' })
    expect(monthlyBaseline.status, monthlyBaseline.text).toBe(201)
    const monthlyBaselineId = String(monthlyBaseline.body.run_id)
    const monthlyBaselineFrozen = await agent.post(`/api/payroll/runs/${monthlyBaselineId}/freeze`)
      .set('Idempotency-Key', 'g82-cycle-half-monthly-baseline-freeze')
      .send({ reason: REASON })
    expect(monthlyBaselineFrozen.status, monthlyBaselineFrozen.text).toBe(201)

    const readiness = await agent.get(`/api/payroll/periods/${may.id}/close-blockers`)
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body.workflow).toMatchObject({
      latest_payment_run_id: cycleRun.id,
      state: 'input_changed_after_freeze',
      reason: 'payroll_run_input_changed_after_freeze',
    })

    await seedDisbursementFixture({ personId: month.person.id, bankId: month.lookups.bankIds[0] })
    const cycleSuccessor = await agent.post('/api/payroll/runs')
      .set('Idempotency-Key', 'g82-cycle-half-successor')
      .send({ pay_cycle_id: cycle.id, version_kind: 'payment' })
    expect(cycleSuccessor.status, cycleSuccessor.text).toBe(201)
    const cycleSuccessorId = String(cycleSuccessor.body.run_id)
    const cycleFrozen = await agent.post(`/api/payroll/runs/${cycleSuccessorId}/freeze`)
      .set('Idempotency-Key', 'g82-cycle-half-successor-freeze')
      .send({ reason: REASON })
    expect(cycleFrozen.status, cycleFrozen.text).toBe(201)

    const monthlySuccessor = await agent.post('/api/payroll/runs')
      .set('Idempotency-Key', 'g82-cycle-half-monthly-successor')
      .send({ accounting_period_id: may.id, version_kind: 'payment' })
    expect(monthlySuccessor.status, monthlySuccessor.text).toBe(201)
    const monthlySuccessorId = String(monthlySuccessor.body.run_id)
    const monthlyFrozen = await agent.post(`/api/payroll/runs/${monthlySuccessorId}/freeze`)
      .set('Idempotency-Key', 'g82-cycle-half-monthly-freeze')
      .send({ reason: REASON })
    expect(monthlyFrozen.status, monthlyFrozen.text).toBe(201)

    const monthlySettlement = await agent.post('/api/settlements')
      .send({ person_id: month.person.id, period: '2026-05' })
    expect(monthlySettlement.status, monthlySettlement.text).toBe(201)
    const settlementId = String(monthlySettlement.body.settlement.id)
    const monthlySettled = await agent.post(`/api/settlements/${settlementId}/settle`).send({})
    expect(monthlySettled.status, monthlySettled.text).toBe(201)
    const monthlyFile = await agent.post('/api/payments/files').send({ scope: '2026-05', channel: 'bank' })
    expect(monthlyFile.status, monthlyFile.text).toBe(201)
    const proposed = await agent.post(`/api/payroll/periods/${may.id}/propose-close`).send({})
    expect(proposed.status, proposed.text).toBe(200)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/payroll/periods/${may.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)
  })

  it('serializes a frozen-path helper mark against an allowance trigger on two connections', async () => {
    await seedPayrollRuleLayer()
    const lookups = await seedLookupsFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
      amount: '50.0000', validFrom: '2026-05-01',
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-05-05', periodEnd: '2026-05-15',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const run = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'frozen' })
    const { rows: contractRows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM employment_contract WHERE id = $1', [month.contract.id],
    )
    const lockReached = deferred<void>()
    const resumeHelper = deferred<void>()
    let helperPid: number | null = null
    const helperPromise = withTransaction(async (tx) => {
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      helperPid = rows[0]!.pid
      const intercepted = txPausedAfterQuery(
        tx,
        (sql) => sql.includes('payroll_mark_runs_for_input_change'),
        () => lockReached.resolve(),
        resumeHelper.promise,
      )
      return markPayrollRunsForInputChange(intercepted, {
        legalEntityId: contractRows[0]!.legal_entity_id,
        contractIds: [month.contract.id],
        from: '2026-05-05',
        to: '2026-05-15',
        source: { kind: 'leave_correction', id: 'LVCORR-G82-LOCK', operation: 'correct' },
        actorId: null,
      })
    })
    const writer = await ownerPool().connect()
    let allowancePromise: Promise<unknown> | null = null
    try {
      await lockReached.promise
      const { rows: writerRows } = await writer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      allowancePromise = writer.query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])
      await waitUntilBlockedBy(helperPid!, writerRows[0]!.pid)
      resumeHelper.resolve()
      const [marked] = await Promise.all([helperPromise, allowancePromise])
      expect(marked).toEqual({ staleRunIds: [], outdatedFrozenRunIds: [run.id] })
    } finally {
      resumeHelper.resolve()
      await helperPromise.catch(() => undefined)
      await allowancePromise?.catch(() => undefined)
      writer.release()
    }
    const { rows: events } = await ownerPool().query<{ source_kind: string; source_id: string }>(
      'SELECT source_kind, source_id FROM payroll_run_input_change_event WHERE payroll_run_id = $1 ORDER BY source_kind, source_id',
      [run.id],
    )
    expect(events).toEqual([
      { source_kind: 'allowance', source_id: allowance.id },
      { source_kind: 'leave_correction', source_id: 'LVCORR-G82-LOCK' },
    ])
  })

  it('lets a correction caller lock the complete sorted subject set before leave rows', async () => {
    const freshness = await import('../../../src/money/payroll/run/freshness.js')
    expect(freshness.lockPayrollInputChangeSubjects).toBeTypeOf('function')
  })

  it('orders two input-change causes by wall-clock time inside one transaction', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'frozen' })
    const { rows: contracts } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM employment_contract WHERE id = $1', [month.contract.id],
    )
    await withTransaction(async (tx) => {
      const input = {
        legalEntityId: contracts[0]!.legal_entity_id,
        contractIds: [month.contract.id],
        from: '2026-05-01',
        to: '2026-05-31',
        actorId: null,
      }
      await markPayrollRunsForInputChange(tx, {
        ...input,
        source: { kind: 'allowance', id: 'G82-CLOCK-A', operation: 'UPDATE' },
      })
      await tx.query('SELECT pg_sleep(0.025)')
      await markPayrollRunsForInputChange(tx, {
        ...input,
        source: { kind: 'leave_correction', id: 'G82-CLOCK-L', operation: 'CORRECT' },
      })
    })
    const { rows: events } = await ownerPool().query<{ source_id: string; recorded_at: Date }>(
      `SELECT source_id, recorded_at FROM payroll_run_input_change_event
        WHERE payroll_run_id = $1 ORDER BY recorded_at, id`,
      [run.id],
    )
    expect(events.map((row) => row.source_id)).toEqual(['G82-CLOCK-A', 'G82-CLOCK-L'])
    expect(events[1]!.recorded_at.getTime()).toBeGreaterThan(events[0]!.recorded_at.getTime())
  })

  it('marks only overlapping monthly runs and leaves frozen, other-period, other-department, and closed-period runs untouched', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeIds = (await seedLookupsFixture()).allowanceTypeIds
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const mayAllowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: allowanceTypeIds[0]!,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
      validTo: '2026-06-01',
    })
    const julyAllowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: allowanceTypeIds[1]!,
      scope: 'general',
      amount: '25.0000',
      validFrom: '2026-07-01',
      validTo: '2026-08-01',
    })
    const mayPeriod = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const junePeriod = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06' })
    const julyClosedPeriod = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-07', status: 'closed' })
    const mayRun = await seedPayrollRunFixture({ accountingPeriodId: mayPeriod.id, versionKind: 'payment', status: 'completed' })
    const frozenRun = await seedPayrollRunFixture({ accountingPeriodId: mayPeriod.id, versionKind: 'payment', sequence: 2, status: 'frozen' })
    const otherNonFrozenRuns = []
    for (const [index, status] of (['queued', 'running', 'halted', 'failed'] as const).entries()) {
      otherNonFrozenRuns.push(await seedPayrollRunFixture({
        accountingPeriodId: mayPeriod.id,
        versionKind: 'payment',
        sequence: index + 3,
        status,
      }))
    }
    const juneRun = await seedPayrollRunFixture({ accountingPeriodId: junePeriod.id, versionKind: 'payment', status: 'completed' })
    const julyClosedRun = await seedPayrollRunFixture({ accountingPeriodId: julyClosedPeriod.id, versionKind: 'payment', status: 'completed' })

    const otherOrg = await seedOrgFixture({ n: 2 })
    const otherMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      org: otherOrg,
      classify: false,
      workedDays: [],
    })
    const otherPeriod = await seedAccountingPeriodFixture({ departmentId: otherMonth.department.id, yearMonth: '2026-05' })
    const otherDepartmentRun = await seedPayrollRunFixture({ accountingPeriodId: otherPeriod.id, versionKind: 'payment', status: 'completed' })

    await ownerPool().query('UPDATE contract_allowance SET amount = 75 WHERE id = $1', [mayAllowance.id])
    await ownerPool().query('UPDATE contract_allowance SET amount = 30 WHERE id = $1', [julyAllowance.id])

    expect(await allowanceStaleAt(mayRun.id)).not.toBeNull()
    for (const run of otherNonFrozenRuns) expect(await allowanceStaleAt(run.id)).not.toBeNull()
    expect(await allowanceStaleAt(frozenRun.id)).toBeNull()
    expect(await allowanceStaleAt(juneRun.id)).toBeNull()
    expect(await allowanceStaleAt(julyClosedRun.id)).toBeNull()
    expect(await allowanceStaleAt(otherDepartmentRun.id)).toBeNull()
  })

  it('shortening an allowance end date invalidates only periods at or after the removed tail', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-01-01',
    })
    const april = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-04' })
    const may = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const june = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06' })
    const aprilRun = await seedPayrollRunFixture({ accountingPeriodId: april.id, versionKind: 'payment', status: 'completed' })
    const mayRun = await seedPayrollRunFixture({ accountingPeriodId: may.id, versionKind: 'payment', status: 'completed' })
    const juneRun = await seedPayrollRunFixture({ accountingPeriodId: june.id, versionKind: 'payment', status: 'completed' })

    await ownerPool().query('UPDATE contract_allowance SET valid_to = $2::date WHERE id = $1', [allowance.id, '2026-05-15'])

    expect(await allowanceStaleAt(aprilRun.id)).toBeNull()
    expect(await allowanceStaleAt(mayRun.id)).not.toBeNull()
    expect(await allowanceStaleAt(juneRun.id)).not.toBeNull()
  })

  it('expands a free-date cycle to selected participant half windows and does not stale another participant cycle', async () => {
    await seedPayrollRuleLayer()
    const lookups = await seedLookupsFixture()
    const selected = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const other = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      org: selected.org,
      classify: false,
      workedDays: [],
    })
    const selectedAllowance = await seedContractAllowanceFixture({
      contractId: selected.contract.id,
      allowanceTypeId: lookups.allowanceTypeIds[0]!,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-10',
      validTo: '2026-05-20',
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-05',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 8,
      participants: [{ contractId: selected.contract.id, personId: selected.person.id, routing: 'direct' }],
    })
    const otherCycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-05',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 8,
      participants: [{ contractId: other.contract.id, personId: other.person.id, routing: 'direct' }],
    })
    const cycleRun = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'completed' })
    const otherCycleRun = await seedPayrollRunFixture({ payCycleId: otherCycle.id, versionKind: 'payment', status: 'completed' })

    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [selectedAllowance.id])

    expect(await allowanceStaleAt(cycleRun.id)).not.toBeNull()
    expect(await allowanceStaleAt(otherCycleRun.id)).toBeNull()
  })

  it('assembles a person from their frozen department slips when a stale sibling-department run contains a colleague change', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const monthA = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const departmentB = await seedOrgFixture({ n: 829 })
    const monthXInB = await seedPayrollMonthFixture({
      org: departmentB,
      personId: monthA.person.id,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const colleagueY = await seedPayrollMonthFixture({
      org: departmentB,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const periodA = await seedAccountingPeriodFixture({ departmentId: monthA.department.id, yearMonth: P5_PERIOD_MAY })
    const periodB = await seedAccountingPeriodFixture({ departmentId: monthXInB.department.id, yearMonth: P5_PERIOD_MAY })
    const frozenRunA = await seedPayrollRunFixture({
      accountingPeriodId: periodA.id,
      versionKind: 'payment',
      status: 'frozen',
    })
    const staleRunB = await seedPayrollRunFixture({
      accountingPeriodId: periodB.id,
      versionKind: 'payment',
      status: 'completed',
    })
    const frozenSlipA = await seedPayslipFixture({
      payrollRunId: frozenRunA.id,
      personId: monthA.person.id,
      contractId: monthA.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    await seedPayslipFixture({
      payrollRunId: staleRunB.id,
      personId: monthA.person.id,
      contractId: monthXInB.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    await seedPayslipFixture({
      payrollRunId: staleRunB.id,
      personId: colleagueY.person.id,
      contractId: colleagueY.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    const allowance = await seedContractAllowanceFixture({
      contractId: colleagueY.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])
    expect(await allowanceStaleAt(staleRunB.id)).not.toBeNull()

    const { agent } = await app.asStaff()
    const assembled = await agent.post('/api/settlements').send({ person_id: monthA.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(201)
    expect(assembled.body.settlement.payslip_ids).toEqual([frozenSlipA.id])
  })

  it('requires frozen P-12 sources and keeps settlement and close stale guards as defense in depth', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '600.0000' }],
    })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])

    const { agent } = await app.asStaff()
    const assemble = await agent.post('/api/settlements').send({ person_id: month.person.id, period: P5_PERIOD_MAY })
    expect(assemble.status, assemble.text).toBe(409)
    expect(assemble.body.code).toBe('ValidationFailed')
    // A non-frozen slip cannot be a real P-12 source. The route refuses it before the
    // allowance freshness guard; the next seeded settlement exercises that guard as
    // defense in depth for an impossible production state.

    const staleSettlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [slip.id],
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    const settle = await agent.post(`/api/settlements/${staleSettlement.id}/settle`).send({})
    expect(settle.status, settle.text).toBe(409)
    expect(settle.body.code).toBe('ValidationFailed')
    expect(settle.body.details).toMatchObject({ reason: 'payroll_run_stale_allowance', run_id: run.id })
    const { rows: settlementRows } = await ownerPool().query<{ status: string; net_payable: string | null }>(
      'SELECT status, net_payable::text AS net_payable FROM settlement WHERE id = $1',
      [staleSettlement.id],
    )
    expect(settlementRows[0]).toEqual({ status: 'assembled', net_payable: null })

    const propose = await agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(propose.status, propose.text).toBe(409)
    expect(propose.body.code).toBe('ValidationFailed')
    expect(propose.body.details).toMatchObject({ reason: 'payroll_run_stale_allowance', run_id: run.id })

    const proposedPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: '2026-06',
      status: 'proposed',
    })
    const juneRun = await seedPayrollRunFixture({ accountingPeriodId: proposedPeriod.id, versionKind: 'payment', status: 'completed' })
    await ownerPool().query(`UPDATE contract_allowance SET valid_to = '2026-06-01' WHERE id = $1`, [allowance.id])
    const juneAllowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: (await seedLookupsFixture()).allowanceTypeIds[1]!,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-06-01',
    })
    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [juneAllowance.id])
    const approve = await agent.post(`/api/payroll/periods/${proposedPeriod.id}/approve-close`).send({})
    expect(approve.status, approve.text).toBe(409)
    expect(approve.body.code).toBe('ValidationFailed')
    expect(approve.body.details).toMatchObject({ reason: 'payroll_run_stale_allowance', run_id: juneRun.id })
  })

  it('refuses P-10 payment-file generation when an instruction traces to a stale run', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    const settlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [slip.id],
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      settled: true,
    })
    await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
    })
    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })

    await expect(
      createPaymentFileService().generate({ channel: 'bank', scope: P5_PERIOD_MAY }, P10_CTX),
    ).rejects.toMatchObject({
      status: 409,
      messageAr: expect.stringContaining('أعد احتساب الرواتب'),
      details: { reason: 'payroll_run_stale_allowance', run_id: run.id },
    })
  })

  it('refuses to transmit a generated file after its source run becomes allowance-stale', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    const settlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [slip.id],
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      settled: true,
    })
    await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
    })
    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, P10_CTX)

    await ownerPool().query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])
    expect(await allowanceStaleAt(run.id)).not.toBeNull()
    await expect(files.transmit(file.id, P10_CTX)).rejects.toMatchObject({
      status: 409,
      messageAr: expect.stringContaining('أعد احتساب الرواتب'),
      details: { reason: 'payroll_run_stale_allowance', run_id: run.id },
    })
  })

  it('serializes P-10 transmission against a concurrent frozen-run input change', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'frozen' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '650.0000',
      deductions: '0.0000',
      net: '650.0000',
    })
    const settlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [slip.id],
      gross: '650.0000',
      deductions: '0.0000',
      net: '650.0000',
      settled: true,
    })
    await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'G82-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
    })
    const files = createPaymentFileService()
    const file = await files.generate({ channel: 'bank', scope: P5_PERIOD_MAY }, P10_CTX)

    const markerWritten = deferred<void>()
    const allowCommit = deferred<void>()
    let markerPid: number | null = null
    const allowanceUpdate = withTransaction(async (tx) => {
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      markerPid = rows[0]!.pid
      await tx.query('UPDATE contract_allowance SET amount = 60 WHERE id = $1', [allowance.id])
      markerWritten.resolve()
      await allowCommit.promise
    })
    let transmit: Promise<void> | null = null
    let transmitResult: unknown
    let transmitFinished = false
    try {
      await markerWritten.promise
      transmit = files.transmit(file.id, P10_CTX).then(
        () => { transmitFinished = true },
        (error: unknown) => { transmitFinished = true; transmitResult = error },
      )
      await waitUntilBlockedBy(markerPid!)
      allowCommit.resolve()
      await allowanceUpdate
      await transmit
      expect(transmitFinished).toBe(true)
      expect(transmitResult).toMatchObject({
        status: 409,
        details: { reason: 'payroll_run_input_changed_after_freeze', run_id: run.id },
      })
      const { rows: fileRows } = await ownerPool().query<{ status: string }>(
        'SELECT status FROM payment_file WHERE id = $1', [file.id],
      )
      expect(fileRows[0]?.status).toBe('generated')
    } finally {
      allowCommit.resolve()
      await allowanceUpdate.catch(() => undefined)
      await transmit?.catch(() => undefined)
    }
  })

  it('recomputes a failed stale run into a new sequence with a new fingerprint while retaining prior evidence', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const { agent } = await app.asStaff()
    const first = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'g82-resume-before-change')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(first.status, first.text).toBe(201)
    const oldRunId = String(first.body.run_id)
    const { rows: oldSnapshot } = await ownerPool().query<{
      id: string
      allowance_fingerprint: string | null
      content_hash: string
    }>(
      `SELECT s.id, s.allowance_fingerprint, s.content_hash
         FROM payroll_run r JOIN payroll_input_snapshot s ON s.id = r.input_snapshot_id
        WHERE r.id = $1`,
      [oldRunId],
    )
    expect(oldSnapshot[0]?.allowance_fingerprint).toBeTruthy()

    // Exercise the real failed/halted resume branch while keeping its original run and
    // immutable input snapshot as history; the following allowance update marks it stale.
    await ownerPool().query(`UPDATE payroll_run SET status = 'failed' WHERE id = $1`, [oldRunId])
    await ownerPool().query('UPDATE contract_allowance SET amount = 80 WHERE id = $1', [allowance.id])
    expect(await allowanceStaleAt(oldRunId)).not.toBeNull()

    const second = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'g82-resume-after-change')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(second.status, second.text).toBe(201)
    const newRunId = String(second.body.run_id)
    const { rows: newSnapshot } = await ownerPool().query<{
      id: string
      allowance_fingerprint: string | null
      content_hash: string
      resumed_from_run_id: string | null
      sequence: number
      allowance_stale_at: Date | null
      snapshot_count: string
    }>(
      `SELECT s.id, s.allowance_fingerprint, s.content_hash, r.resumed_from_run_id,
              r.sequence, r.allowance_stale_at,
              (SELECT count(*)::text FROM payroll_input_snapshot WHERE payroll_run_id = ANY($2::text[])) AS snapshot_count
         FROM payroll_run r JOIN payroll_input_snapshot s ON s.id = r.input_snapshot_id
        WHERE r.id = $1`,
      [newRunId, [oldRunId, newRunId]],
    )
    expect(newSnapshot[0]?.resumed_from_run_id).toBe(oldRunId)
    expect(newSnapshot[0]?.sequence).toBe(2)
    expect(newSnapshot[0]?.id).not.toBe(oldSnapshot[0]?.id)
    const currentAmount = (await ownerPool().query<{ amount: string }>(
      'SELECT amount::text AS amount FROM contract_allowance WHERE id = $1',
      [allowance.id],
    )).rows[0]?.amount
    expect(currentAmount).toBe('80.0000')
    const currentFingerprint = await withTransaction(async () => {
      const inputs = await readPayrollInputs(newRunId, P10_CTX)
      return readPayrollAllowanceFingerprint(inputs)
    })
    expect(newSnapshot[0]?.allowance_fingerprint).toBe(currentFingerprint.fingerprint)
    expect(newSnapshot[0]?.allowance_fingerprint).not.toBe(oldSnapshot[0]?.allowance_fingerprint)
    expect(newSnapshot[0]?.content_hash).not.toBe(oldSnapshot[0]?.content_hash)
    expect(newSnapshot[0]?.allowance_stale_at).toBeNull()
    expect(newSnapshot[0]?.snapshot_count).toBe('2')
    expect(await allowanceStaleAt(oldRunId)).not.toBeNull()
  })

  it('blocks stale predecessor and payment freeze, then recomputes, freezes, and settles the current allowance', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const lookups = await seedLookupsFixture()
    await seedDisbursementFixture({ personId: month.person.id, bankId: lookups.bankIds[0] })
    const { agent } = await app.asStaff()
    const start = async (versionKind: 'audit' | 'post_audit' | 'payment', key: string) => agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', key)
      .send({ accounting_period_id: period.id, version_kind: versionKind })

    const audit = await start('audit', 'g82-real-flow-audit-1')
    expect(audit.status, audit.text).toBe(201)
    const auditRunId = String(audit.body.run_id)
    expect((await ownerPool().query<{ status: string }>(
      'SELECT status FROM payroll_run WHERE id = $1', [auditRunId],
    )).rows[0]?.status).toBe('completed')

    const firstPostAudit = await start('post_audit', 'g82-real-flow-post-audit-1')
    expect(firstPostAudit.status, firstPostAudit.text).toBe(201)
    const stalePredecessorId = String(firstPostAudit.body.run_id)
    expect((await ownerPool().query<{ status: string; frozen: boolean }>(
      'SELECT status, frozen FROM payroll_run WHERE id = $1', [auditRunId],
    )).rows[0]).toEqual({ status: 'frozen', frozen: true })

    await ownerPool().query('UPDATE contract_allowance SET amount = 80 WHERE id = $1', [allowance.id])
    expect(await allowanceStaleAt(stalePredecessorId)).not.toBeNull()
    expect(await allowanceStaleAt(auditRunId)).toBeNull()

    const refusedPaymentStart = await start('payment', 'g82-real-flow-payment-refused')
    expect(refusedPaymentStart.status, refusedPaymentStart.text).toBe(409)
    expect(refusedPaymentStart.body.details).toMatchObject({
      reason: 'payroll_run_stale_allowance',
      run_id: stalePredecessorId,
    })

    const freshPostAudit = await start('post_audit', 'g82-real-flow-post-audit-2')
    expect(freshPostAudit.status, freshPostAudit.text).toBe(201)
    const freshPredecessorId = String(freshPostAudit.body.run_id)
    expect((await ownerPool().query<{ sequence: number; allowance_stale_at: Date | null }>(
      'SELECT sequence, allowance_stale_at FROM payroll_run WHERE id = $1', [freshPredecessorId],
    )).rows[0]).toEqual({ sequence: 2, allowance_stale_at: null })

    const firstPayment = await start('payment', 'g82-real-flow-payment-1')
    expect(firstPayment.status, firstPayment.text).toBe(201)
    const stalePaymentId = String(firstPayment.body.run_id)
    expect(await allowanceStaleAt(stalePaymentId)).toBeNull()
    expect((await ownerPool().query<{ frozen: boolean; status: string }>(
      'SELECT frozen, status FROM payroll_run WHERE id = $1', [freshPredecessorId],
    )).rows[0]).toEqual({ frozen: true, status: 'frozen' })

    await ownerPool().query('UPDATE contract_allowance SET amount = 100 WHERE id = $1', [allowance.id])
    expect(await allowanceStaleAt(stalePaymentId)).not.toBeNull()
    const freezeRefused = await agent
      .post(`/api/payroll/runs/${stalePaymentId}/freeze`)
      .set('Idempotency-Key', 'g82-real-flow-freeze-refused')
      .send({ reason: 'تجميد النسخة النهائية للتسوية' })
    expect(freezeRefused.status, freezeRefused.text).toBe(409)
    expect(freezeRefused.body.details).toMatchObject({ reason: 'payroll_run_stale_allowance', run_id: stalePaymentId })

    const freshPayment = await start('payment', 'g82-real-flow-payment-2')
    expect(freshPayment.status, freshPayment.text).toBe(201)
    const freshPaymentId = String(freshPayment.body.run_id)
    expect((await ownerPool().query<{ sequence: number; allowance_stale_at: Date | null }>(
      'SELECT sequence, allowance_stale_at FROM payroll_run WHERE id = $1', [freshPaymentId],
    )).rows[0]).toEqual({ sequence: 2, allowance_stale_at: null })
    const frozen = await agent
      .post(`/api/payroll/runs/${freshPaymentId}/freeze`)
      .set('Idempotency-Key', 'g82-real-flow-freeze-fresh')
      .send({ reason: 'تجميد النسخة النهائية للتسوية' })
    expect(frozen.status, frozen.text).toBe(201)
    expect(frozen.body).toMatchObject({ run_id: freshPaymentId, frozen: true, status: 'frozen' })

    const assembled = await agent
      .post('/api/settlements')
      .set('Idempotency-Key', 'g82-real-flow-assemble')
      .send({ person_id: month.person.id, period: P5_PERIOD_MAY })
    expect(assembled.status, assembled.text).toBe(201)
    const settlementId = String(assembled.body.settlement.id)
    const settled = await agent
      .post(`/api/settlements/${settlementId}/settle`)
      .set('Idempotency-Key', 'g82-real-flow-settle')
    expect(settled.status, settled.text).toBe(201)
    expect(settled.body.settlement.status).toBe('settled')

    const file = await agent.post('/api/payments/files').send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(file.status, file.text).toBe(201)
    const proposed = await agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(proposed.status, proposed.text).toBe(200)
    const checker = await app.asStaff()
    const approved = await checker.agent.post(`/api/payroll/periods/${period.id}/approve-close`).send({})
    expect(approved.status, approved.text).toBe(200)
  })

  it('serializes a payment start behind an allowance write and fingerprints the new amount', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const previousPayment = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      status: 'completed',
    })
    expect(await allowanceStaleAt(previousPayment.id)).toBeNull()
    const writer = await ownerPool().connect()
    const { rows: pidRows } = await writer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    const writerPid = pidRows[0]!.pid
    let responsePromise: Promise<AgentHttpResponse> | null = null
    try {
      await writer.query('BEGIN')
      await writer.query('SELECT id FROM accounting_period WHERE id = $1 FOR UPDATE', [period.id])
      const { agent } = await app.asStaff()
      responsePromise = agent
        .post('/api/payroll/runs')
        .set('Idempotency-Key', 'g82-concurrent-payment-start')
        .send({ accounting_period_id: period.id, version_kind: 'payment' })
        .then((response) => response)
      await waitUntilBlockedBy(writerPid)

      await writer.query('UPDATE contract_allowance SET amount = 80 WHERE id = $1', [allowance.id])
      await writer.query('COMMIT')
      const started = await responsePromise
      expect(started.status, started.text).toBe(201)
      const runId = String(started.body.run_id)
      const { rows } = await ownerPool().query<{
        status: string
        allowance_stale_at: Date | null
        allowance_fingerprint: string | null
      }>(
        `SELECT r.status, r.allowance_stale_at, s.allowance_fingerprint
           FROM payroll_run r
           JOIN payroll_input_snapshot s ON s.id = r.input_snapshot_id
          WHERE r.id = $1`,
        [runId],
      )
      expect(['completed', 'halted']).toContain(rows[0]?.status)
      expect(rows[0]?.allowance_stale_at).toBeNull()
      const recomputedFingerprint = await withTransaction(async () => {
        const inputs = await readPayrollInputs(runId, P10_CTX)
        return readPayrollAllowanceFingerprint(inputs)
      })
      const currentAmount = (await ownerPool().query<{ amount: string }>(
        'SELECT amount::text AS amount FROM contract_allowance WHERE id = $1',
        [allowance.id],
      )).rows[0]?.amount
      expect(currentAmount).toBe('80.0000')
      expect(rows[0]?.allowance_fingerprint).toBe(recomputedFingerprint.fingerprint)
      expect(await allowanceStaleAt(previousPayment.id)).not.toBeNull()
    } finally {
      await writer.query('ROLLBACK').catch(() => undefined)
      writer.release()
      await responsePromise?.catch(() => undefined)
    }
  })

  it('keeps start and inline compute in subject-then-contract order across separate connections', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const queued = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
      status: 'queued',
    })
    const { rows: runRows } = await ownerPool().query<{ computed_by: string; legal_entity_id: string }>(
      'SELECT computed_by, legal_entity_id FROM payroll_run WHERE id = $1',
      [queued.id],
    )
    const computeContext = { ...P10_CTX, actorId: runRows[0]!.computed_by, legalEntityId: runRows[0]!.legal_entity_id }
    const lockReached = deferred<void>()
    const resumeCompute = deferred<void>()
    let computePid: number | null = null
    let startPromise: Promise<AgentHttpResponse> | null = null
    const computePromise = withTransaction(async (tx) => {
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      computePid = rows[0]!.pid
      const intercepted = txPausedAfterQuery(
        tx,
        (sql) => sql.includes('pg_advisory_xact_lock'),
        () => lockReached.resolve(),
        resumeCompute.promise,
      )
      await runComputeInline(intercepted, queued.id, computeContext)
    })
    try {
      await lockReached.promise
      const { agent } = await app.asStaff()
      startPromise = agent
        .post('/api/payroll/runs')
        .set('Idempotency-Key', 'g82-lock-order-start-compute')
        .send({ accounting_period_id: period.id, version_kind: 'audit' })
        .then((response) => response)
      await waitUntilBlockedBy(computePid!)
      resumeCompute.resolve()
      const [computed, started] = await Promise.all([computePromise, startPromise])
      expect(computed).toBeUndefined()
      expect(started.status, started.text).toBe(201)
    } finally {
      resumeCompute.resolve()
      await computePromise.catch(() => undefined)
      await startPromise?.catch(() => undefined)
    }
  })

  it('serializes inline compute against an allowance write without leaving a fresh outdated run', async () => {
    await seedPayrollRuleLayer()
    const allowanceTypeId = (await seedLookupsFixture()).allowanceTypeIds[0]!
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId,
      scope: 'general',
      amount: '50.0000',
      validFrom: '2026-05-01',
    })
    const queued = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
      status: 'queued',
    })
    const { rows: runRows } = await ownerPool().query<{ computed_by: string; legal_entity_id: string }>(
      'SELECT computed_by, legal_entity_id FROM payroll_run WHERE id = $1',
      [queued.id],
    )
    const computeContext = { ...P10_CTX, actorId: runRows[0]!.computed_by, legalEntityId: runRows[0]!.legal_entity_id }
    const lockReached = deferred<void>()
    const resumeCompute = deferred<void>()
    let computePid: number | null = null
    const computePromise = withTransaction(async (tx) => {
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      computePid = rows[0]!.pid
      const intercepted = txPausedAfterQuery(
        tx,
        (sql) => sql.includes('FROM accounting_period WHERE id = $1 FOR UPDATE'),
        () => lockReached.resolve(),
        resumeCompute.promise,
      )
      await runComputeInline(intercepted, queued.id, computeContext)
    })
    const writer = await ownerPool().connect()
    let writePromise: Promise<unknown> | null = null
    try {
      await lockReached.promise
      const { rows: writerPids } = await writer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      writePromise = writer.query('UPDATE contract_allowance SET amount = 80 WHERE id = $1', [allowance.id])
      await waitUntilBlockedBy(computePid!, writerPids[0]!.pid)
      resumeCompute.resolve()
      await computePromise
      await writePromise
      expect(['completed', 'halted']).toContain(
        (await ownerPool().query<{ status: string }>('SELECT status FROM payroll_run WHERE id = $1', [queued.id])).rows[0]?.status,
      )
      expect(await allowanceStaleAt(queued.id)).not.toBeNull()
    } finally {
      resumeCompute.resolve()
      await computePromise.catch(() => undefined)
      await writePromise?.catch(() => undefined)
      writer.release()
    }
  })
})
