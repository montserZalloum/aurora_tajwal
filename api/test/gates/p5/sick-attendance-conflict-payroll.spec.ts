import { beforeEach, describe, expect, it } from 'vitest'
import { closeBlockers, overrideBlocker } from '../../../src/money/payroll/close/periods.service.js'
import { PayrollRunModule } from '../../../src/money/payroll/payroll-run.module.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { reconcileSickLeaveAttendanceConflicts } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { runComputeInline } from '../../../src/money/payroll/run/compute.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { attendanceRecordWriteHooks } from '../../../src/operations/attendance/records/write-hooks.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const BASE_CTX: WriteContext = {
  actorId: 'G93-PAYROLL-TEST',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'G93-PAYROLL-TEST',
}

describe('G-93 · sick conflict payroll, freeze, and close protections', () => {
  beforeEach(async () => {
    await seedPayrollRuleLayer()
  })

  it('rechecks live attendance after prefetched inputs and halts every contract for that person at zero', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const conflicted = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const secondContract = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000',
      workedDays: [], personId: conflicted.person.id, org: conflicted.org, departmentId: conflicted.department.id,
      jobTitleId: conflicted.lookups.jobTitleIds[1],
    })
    const unaffected = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], org: conflicted.org, departmentId: conflicted.department.id, ssEnrolled: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: conflicted.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id, status: 'queued' })

    // This is the exact start-path shape: payroll has already prefetched the employee's inputs,
    // then an approved sick request arrives before the final in-transaction price pass.
    const prefetched = await readPayrollInputs(run.id, BASE_CTX)
    const oldInput = prefetched.find((input) => input.contract.id === conflicted.contract.id)
    expect(oldInput?.leaveRequests).toHaveLength(0)
    expect(oldInput?.rollup.basicSeconds).toBeGreaterThan(0)

    const request = await seedLeaveRequestFixture({
      personId: conflicted.person.id, contractId: conflicted.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const ctx = { ...BASE_CTX, legalEntityId: conflicted.org.legalEntityId }
    await withTransaction((tx) => runComputeInline(tx, run.id, ctx, prefetched))
    const readContext: ScopeContext = {
      principal: {
        userAccountId: BASE_CTX.actorId,
        realm: 'staff',
        roles: ['payroll_accountant'],
        permissions: ['payroll.run.read'],
        legalEntityId: conflicted.org.legalEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: conflicted.org.legalEntityId }],
      asOf: '2026-05-31',
    }
    const runResponse = await createPayrollRunService().get(readContext, run.id)
    expect(runResponse.halts.find((halt) => halt.reason === 'sick_leave_attendance_conflict'))
      .toMatchObject({ conflict_dates: ['2026-05-12'] })

    const { rows: slips } = await ownerPool().query<{
      person_id: string
      employment_contract_id: string
      status: string
      halt_reason: string | null
      gross: string
      deductions: string
      net: string
    }>(
      `SELECT person_id, employment_contract_id, status, halt_reason,
              gross::text, deductions::text, net::text
         FROM payslip WHERE payroll_run_id = $1 ORDER BY person_id, employment_contract_id`,
      [run.id],
    )
    const conflictSlips = slips.filter((slip) => slip.person_id === conflicted.person.id)
    expect(conflictSlips.map((slip) => slip.employment_contract_id).sort()).toEqual(
      [conflicted.contract.id, secondContract.contract.id].sort(),
    )
    for (const slip of conflictSlips) {
      expect(slip).toMatchObject({
        status: 'halted',
        halt_reason: 'sick_leave_attendance_conflict',
        gross: '0.0000',
        deductions: '0.0000',
        net: '0.0000',
      })
      const lines = await ownerPool().query('SELECT id FROM payslip_line WHERE payslip_id = (SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2)', [run.id, slip.employment_contract_id])
      expect(lines.rows, 'neither basic attendance nor sick-leave pay is priced for the conflicted person').toHaveLength(0)
    }

    const otherSlip = slips.find((slip) => slip.person_id === unaffected.person.id)
    expect(otherSlip?.status, `unrelated person result: ${JSON.stringify(otherSlip)}`).toBe('computed')
    const basicLines = await ownerPool().query(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'basic'`,
      [run.id, unaffected.person.id],
    )
    expect(basicLines.rows.length, 'unrelated people continue through the same run').toBeGreaterThan(0)

    const queue = await ownerPool().query<{
      id: string; status: string; blocks_close: boolean; evidence: Record<string, unknown>
    }>(
      `SELECT id, status, blocks_close, evidence FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'sick_leave_attendance_conflict'
          AND person_id = $2 AND subject_ref->>'entry_date' = '2026-05-12'`,
      [conflicted.org.legalEntityId, conflicted.person.id],
    )
    expect(queue.rows).toHaveLength(1)
    expect(queue.rows[0]).toMatchObject({ status: 'open', blocks_close: true })
    expect(queue.rows[0]?.evidence).toMatchObject({
      entry_date: '2026-05-12',
      leave_request_ids: [request.id],
    })
  })

  it('forces close and freeze blockers, then auto-closes only after a live correction measurement', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], ssEnrolled: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const ctx = { ...BASE_CTX, legalEntityId: month.org.legalEntityId }
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId,
      personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)).toHaveLength(1)
    const queue = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE legal_entity_id = $1
        AND kind = 'sick_leave_attendance_conflict' AND person_id = $2 AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id],
    )
    const queueItemId = queue.rows[0]?.id
    if (!queueItemId) throw new Error('the positive live measurement did not raise a conflict item')

    const blockers = await closeBlockers(period.id, ctx)
    expect(blockers.items).toContainEqual(expect.objectContaining({
      kind: 'sick_leave_attendance_conflict', queue_item_id: queueItemId,
    }))
    await expect(overrideBlocker(period.id, {
      queue_item_id: queueItemId, reason_code_id: null, note: 'محاولة تجاوز اختبارية',
    }, ctx)).rejects.toMatchObject({ code: 'ValidationFailed', status: 409 })

    const run = await seedPayrollRunFixture({
      versionKind: 'payment', accountingPeriodId: period.id, status: 'completed',
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id, personId: month.person.id, contractId: month.contract.id,
      periodRef: '2026-05', gross: '600.0000', deductions: '0.0000', net: '600.0000',
    })
    const payroll = createPayrollRunService()
    await expect(payroll.freeze(run.id, { reason: 'تجميد نسخة الدفع' }, ctx)).rejects.toMatchObject({
      code: 'SickLeaveAttendanceConflict',
      details: { queue_item_id: queueItemId, entry_date: '2026-05-12' },
    })

    // T-6 invokes this same attendanceRecordWriteHooks registry after excluding an attendance
    // record. Keep the original row as correction history; only the human correction marks it
    // excluded, clearing the positive live measurement without changing approved leave.
    new PayrollRunModule()
    const records = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE legal_entity_id = $1 AND person_id = $2
        AND entry_date = '2026-05-12'::date AND NOT voided_by_reattribution`,
      [month.org.legalEntityId, month.person.id],
    )
    if (!records.rows[0]) throw new Error('expected the retained attendance record for the correction measurement')
    await withTransaction(async (tx) => {
      await tx.query(
        `UPDATE attendance_record SET voided_by_reattribution = true WHERE id = $1`,
        [records.rows[0]!.id],
      )
      await attendanceRecordWriteHooks.run({
        tx,
        legalEntityId: month.org.legalEntityId,
        attendanceRecordIds: [records.rows[0]!.id],
        ctx,
      })
    })
    const closed = await ownerPool().query<{
      status: string; resolution_kind: string | null; resolved_by: string | null
    }>(
      `SELECT status, resolution_kind, resolved_by FROM review_queue_item WHERE id = $1`, [queueItemId],
    )
    expect(closed.rows[0]).toEqual({
      status: 'resolved', resolution_kind: 'condition_cleared', resolved_by: 'system',
    })
    const closeAudit = await ownerPool().query(
      `SELECT id FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = $1
        AND after->>'resolution_kind' = 'condition_cleared'`, [queueItemId],
    )
    expect(closeAudit.rows.length, 'the live correction closure preserves audit history').toBeGreaterThan(0)

    const resolvedRun = await seedPayrollRunFixture({
      versionKind: 'audit', accountingPeriodId: period.id, status: 'queued',
    })
    const resolvedInputs = await readPayrollInputs(resolvedRun.id, ctx)
    const correctedInput = resolvedInputs.find((input) => input.contract.id === month.contract.id)
    expect(correctedInput?.rollup.basicSeconds,
      'after the T-6 exclusion, the conflicted date contributes no payroll basic hours').toBe(0)
    await withTransaction((tx) => runComputeInline(tx, resolvedRun.id, ctx, resolvedInputs))
    const resolvedSlip = await ownerPool().query<{ status: string; halt_reason: string | null }>(
      'SELECT status, halt_reason FROM payslip WHERE payroll_run_id = $1 AND person_id = $2',
      [resolvedRun.id, month.person.id],
    )
    expect(resolvedSlip.rows[0]).toEqual({ status: 'computed', halt_reason: null })
    const resolvedLines = await ownerPool().query<{ line_type: string; amount: string }>(
      `SELECT line_type, amount::text FROM payslip_line
        WHERE payslip_id = (SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2)`,
      [resolvedRun.id, month.person.id],
    )
    expect(resolvedLines.rows.some((line) => line.line_type === 'leave_pay' && line.amount !== '0.0000'),
      'after T-6 resolves the conflict, payroll prices the approved sick entitlement').toBe(true)

    await ownerPool().query(
      `UPDATE payslip SET status = 'halted', halt_reason = 'sick_leave_attendance_conflict',
              gross = 0, deductions = 0, net = 0 WHERE id = $1`,
      [slip.id],
    )
    await expect(payroll.freeze(run.id, { reason: 'تجميد نسخة الدفع' }, ctx)).rejects.toMatchObject({
      code: 'SickLeaveAttendanceConflict',
      details: { payslip_id: slip.id, person_id: month.person.id },
    })
    const stillRetained = await ownerPool().query<{ status: string }>(
      `SELECT status FROM leave_request WHERE id = $1`, [request.id],
    )
    expect(stillRetained.rows[0]?.status).toBe('approved')
  })

  it('rechecks the prior person when an attendance record is re-paired', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const priorOwner = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const nextOwner = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], org: priorOwner.org, departmentId: priorOwner.department.id,
    })
    await seedLeaveRequestFixture({
      personId: priorOwner.person.id, contractId: priorOwner.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    new PayrollRunModule()
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: priorOwner.org.legalEntityId,
      personIds: [priorOwner.person.id],
    }))
    const oldConflict = measured.get(priorOwner.person.id)?.[0]
    if (!oldConflict) throw new Error('expected a conflict for the original attendance owner')
    const record = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1
        AND entry_date = '2026-05-12'::date AND NOT voided_by_reattribution`,
      [priorOwner.contract.id],
    )
    const attendanceRecordId = record.rows[0]?.id
    if (!attendanceRecordId) throw new Error('expected the original attendance record')

    await withTransaction(async (tx) => {
      await tx.query(
        `UPDATE punch_pair SET employment_contract_id = $2
          WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'::date`,
        [priorOwner.contract.id, nextOwner.contract.id],
      )
      await tx.query(
        `UPDATE attendance_record SET person_id = $2, employment_contract_id = $3 WHERE id = $1`,
        [attendanceRecordId, nextOwner.person.id, nextOwner.contract.id],
      )
      await attendanceRecordWriteHooks.run({
        tx,
        legalEntityId: priorOwner.org.legalEntityId,
        attendanceRecordIds: [attendanceRecordId],
        ctx: BASE_CTX,
      })
    })

    const retained = await ownerPool().query<{
      person_id: string; employment_contract_id: string; voided_by_reattribution: boolean
    }>(
      'SELECT person_id, employment_contract_id, voided_by_reattribution FROM attendance_record WHERE id = $1',
      [attendanceRecordId],
    )
    expect(retained.rows[0]).toEqual({
      person_id: nextOwner.person.id,
      employment_contract_id: nextOwner.contract.id,
      voided_by_reattribution: false,
    })
    const closed = await ownerPool().query<{ status: string; resolution_kind: string | null }>(
      'SELECT status, resolution_kind FROM review_queue_item WHERE id = $1', [oldConflict.queueItemIds[0]],
    )
    expect(closed.rows[0]).toEqual({ status: 'resolved', resolution_kind: 'condition_cleared' })
  })
})
