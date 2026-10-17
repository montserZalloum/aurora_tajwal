import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedLookupsFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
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

  it('refuses stale results at P-12 assembly/settlement and both P-11 close steps with the shared actionable 409', async () => {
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
    expect(assemble.body.details).toMatchObject({ reason: 'payroll_run_stale_allowance', run_id: run.id })
    expect(assemble.body.message_ar).toContain('أعد احتساب الرواتب')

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
    expect(newSnapshot[0]?.allowance_fingerprint).toBeTruthy()
    expect(newSnapshot[0]?.allowance_fingerprint).not.toBe(oldSnapshot[0]?.allowance_fingerprint)
    expect(newSnapshot[0]?.content_hash).not.toBe(oldSnapshot[0]?.content_hash)
    expect(newSnapshot[0]?.allowance_stale_at).toBeNull()
    expect(newSnapshot[0]?.snapshot_count).toBe('2')
    expect(await allowanceStaleAt(oldRunId)).not.toBeNull()
  })

  it('serializes a write racing a payment start, snapshot, and computation across separate database connections', async () => {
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
      await writer.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('payroll:allowance:' || $1, 0))`,
        [month.contract.id],
      )
      const { agent } = await app.asStaff()
      responsePromise = agent
        .post('/api/payroll/runs')
        .set('Idempotency-Key', 'g82-concurrent-payment-start')
        .send({ accounting_period_id: period.id, version_kind: 'payment' })
        .then((response) => response)

      let waitingPid: number | null = null
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline && waitingPid === null) {
        const { rows } = await ownerPool().query<{ pid: number }>(
          `SELECT pid FROM pg_stat_activity
            WHERE pid <> $1
              AND wait_event_type = 'Lock'
              AND query LIKE '%pg_advisory_xact_lock%payroll:allowance%'
            ORDER BY query_start DESC LIMIT 1`,
          [writerPid],
        )
        waitingPid = rows[0]?.pid ?? null
        if (waitingPid === null) await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(waitingPid, 'the app connection waits on the writer connection\'s allowance lock').not.toBeNull()
      expect(waitingPid).not.toBe(writerPid)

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
      expect(rows[0]?.allowance_fingerprint).toBeTruthy()
      expect(await allowanceStaleAt(previousPayment.id)).not.toBeNull()
    } finally {
      await writer.query('ROLLBACK').catch(() => undefined)
      writer.release()
      await responsePromise?.catch(() => undefined)
    }
  })
})
