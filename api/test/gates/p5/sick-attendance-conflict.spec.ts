import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedLeaveRequestFixture, seedLeaveTypesFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { createLeaveRequestService } from '../../../src/money/payroll/index.js'
import { lockPersonSegments } from '../../../src/operations/attendance/index.js'
import { refuseSickLeaveApprovalForAttendance, runSickLeaveAttendanceConflictWriteCheck } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

const CONCURRENCY_CTX: WriteContext = {
  actorId: 'G93-CONCURRENCY',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'G93-CONCURRENCY-REQUEST',
}

describe('G-93 · sick leave approval versus payroll attendance', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  beforeEach(async () => {
    await seedPayrollRuleLayer()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  it('refuses the whole sick request with a stable 409 and sorted actionable dates before writing approval', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [],
    })
    const otherContract = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [12, 13],
      personId: month.person.id,
      org: month.org,
      departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1],
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sickTypeId,
      from: '2026-05-10',
      to: '2026-05-14',
      days: '5.00',
      status: 'requested',
    })
    const { agent } = await app.asStaff()

    const response = await agent.post(`/api/leave-requests/${request.id}/approve`).send({
      note: null,
      document_key: null,
      condition_kind: null,
    })

    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('SickLeaveAttendanceConflict')
    expect(response.body.message_ar).toContain('2026-05-12')
    expect(response.body.message_ar).toContain('2026-05-13')
    expect(response.body.message_ar.indexOf('2026-05-12')).toBeLessThan(response.body.message_ar.indexOf('2026-05-13'))
    expect(response.body.message_ar).toContain('صحّح الحضور')
    expect(response.body.message_ar).toContain('المسؤول المخوّل')

    const { rows } = await ownerPool().query<{ status: string; tier_applied: unknown[] }>(
      'SELECT status, tier_applied FROM leave_request WHERE id = $1',
      [request.id],
    )
    expect(rows[0]).toMatchObject({ status: 'requested', tier_applied: [] })

    await ownerPool().query(
      `UPDATE attendance_record SET voided_by_reattribution = true
        WHERE employment_contract_id = $1
          AND entry_date BETWEEN '2026-05-10'::date AND '2026-05-14'::date
          AND NOT voided_by_reattribution`,
      [otherContract.contract.id],
    )
    const retried = await agent.post(`/api/leave-requests/${request.id}/approve`).send({
      note: null, document_key: null, condition_kind: null,
    })
    expect(retried.status, retried.text).toBe(200)
    expect(retried.body.request.status).toBe('approved')
  })

  it('keeps the new refusal sick-only when annual leave covers an attended date', async () => {
    const types = await seedLeaveTypesFixture()
    const annualTypeId = types.ANNUAL
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: annualTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const attendance = await ownerPool().query<{ basic_seconds: number }>(
      `SELECT dc.basic_seconds FROM attendance_record ar
        JOIN day_classification dc ON dc.attendance_record_id = ar.id
       WHERE ar.person_id = $1 AND ar.entry_date = '2026-05-12'::date
         AND NOT ar.voided_by_reattribution`,
      [month.person.id],
    )
    expect(attendance.rows[0]?.basic_seconds).toBeGreaterThan(0)

    const approved = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ANNUAL-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-ANNUAL-APPROVAL',
    })
    expect(approved.request.status).toBe('approved')
  })

  it('counts a reduced zero-pay roster work day until attendance is excluded', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], zeroSecondDays: [12],
    })
    const day = await ownerPool().query<{ roster_day_kind: string | null; actual_seconds: number; basic_seconds: number }>(
      `SELECT dc.roster_day_kind, dc.actual_seconds, dc.basic_seconds
         FROM attendance_record ar JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.person_id = $1 AND ar.entry_date = '2026-05-12'::date AND NOT ar.voided_by_reattribution`,
      [month.person.id],
    )
    expect(day.rows[0]).toEqual({ roster_day_kind: 'work', actual_seconds: 0, basic_seconds: 0 })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })

    await expect(createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ZERO-PAY-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-ZERO-PAY-APPROVAL',
    })).rejects.toMatchObject({ status: 409, code: 'SickLeaveAttendanceConflict' })
  })

  it('counts positive payroll attendance on a rest day even though it is not basic time', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      restWeekdays: [2], workedDays: [12],
    })
    const day = await ownerPool().query<{ roster_day_kind: string | null; actual_seconds: number; basic_seconds: number; rest_day_seconds: number }>(
      `SELECT dc.roster_day_kind, dc.actual_seconds, dc.basic_seconds, dc.rest_day_seconds
         FROM attendance_record ar JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.person_id = $1 AND ar.entry_date = '2026-05-12'::date AND NOT ar.voided_by_reattribution`,
      [month.person.id],
    )
    expect(day.rows[0]?.roster_day_kind).toBe('rest')
    expect(day.rows[0]?.actual_seconds).toBeGreaterThan(0)
    expect(day.rows[0]?.basic_seconds).toBe(0)
    expect(day.rows[0]?.rest_day_seconds).toBeGreaterThan(0)
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })

    await expect(createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-REST-DAY-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-REST-DAY-APPROVAL',
    })).rejects.toMatchObject({ status: 409, code: 'SickLeaveAttendanceConflict' })
  })

  it('does not expose conflict dates to an account without leave-decision permission', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const { agent } = await app.asStaffWith(['payroll.leave.read'])

    const response = await agent.post(`/api/leave-requests/${request.id}/approve`).send({
      note: null, document_key: null, condition_kind: null,
    })

    expect(response.status, response.text).toBe(403)
    expect(response.body.code).not.toBe('SickLeaveAttendanceConflict')
    expect(response.body.message_ar ?? '').not.toContain('2026-05-12')
    const state = await ownerPool().query<{ status: string }>(
      'SELECT status FROM leave_request WHERE id = $1', [request.id],
    )
    expect(state.rows[0]?.status).toBe('requested')
  })

  it('keeps approval and conflict-date details inside the caller legal entity', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const home = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const request = await seedLeaveRequestFixture({
      personId: home.person.id, contractId: home.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    expect(second.id).not.toBe(home.org.legalEntityId)
    const { agent } = await app.asStaffOf(second.id)

    const response = await agent.post(`/api/leave-requests/${request.id}/approve`).send({
      note: null, document_key: null, condition_kind: null,
    })

    expect(response.status, response.text).toBe(404)
    expect(response.body.message_ar ?? '').not.toContain('2026-05-12')
    const state = await ownerPool().query<{ status: string }>(
      'SELECT status FROM leave_request WHERE id = $1', [request.id],
    )
    expect(state.rows[0]?.status).toBe('requested')
  })

  it('serializes the approval and attendance writer on two database connections in both orderings', async () => {
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ('p5-fixture', 'staff', 'p5-fixture', 'P5 fixture actor', 'active', 'p5-fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const first = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12],
    })
    const second = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12], org: first.org,
    })
    const firstRequest = await seedLeaveRequestFixture({
      personId: first.person.id, contractId: first.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const secondRequest = await seedLeaveRequestFixture({
      personId: second.person.id, contractId: second.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ('G93-CONCURRENCY-APPROVER', 'staff', 'g93-concurrency-approver', 'G-93 concurrency approver', 'active', 'p5-fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    const firstRecord = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'::date LIMIT 1`,
      [first.contract.id],
    )
    const secondRecord = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'::date LIMIT 1`,
      [second.contract.id],
    )
    if (!firstRecord.rows[0] || !secondRecord.rows[0]) throw new Error('expected classified May 12 attendance fixtures')
    await ownerPool().query('UPDATE attendance_record SET voided_by_reattribution = true WHERE id = ANY($1::text[])', [
      [firstRecord.rows[0].id, secondRecord.rows[0].id],
    ])

    const writer = await ownerPool().connect()
    const approver = await ownerPool().connect()
    try {
      // Writer owns the advisory lock and has made attendance live in its uncommitted view.
      await writer.query('BEGIN')
      await lockPersonSegments(writer, first.person.id)
      await writer.query('UPDATE attendance_record SET voided_by_reattribution = false WHERE id = $1', [firstRecord.rows[0].id])
      await runSickLeaveAttendanceConflictWriteCheck({
        tx: writer,
        legalEntityId: first.org.legalEntityId,
        attendanceRecordIds: [firstRecord.rows[0].id],
        ctx: CONCURRENCY_CTX,
      })

      // Approval waits on a different connection, then sees the committed positive basic day.
      await approver.query('BEGIN')
      let approvalSettled = false
      const approval = refuseSickLeaveApprovalForAttendance(approver, {
        legalEntityId: first.org.legalEntityId,
        personId: first.person.id,
        fromDate: '2026-05-12',
        toDate: '2026-05-12',
      }).then(() => ({ refused: false }), (error: unknown) => ({ refused: true, error }))
        .finally(() => { approvalSettled = true })
      await new Promise((resolve) => setTimeout(resolve, 40))
      expect(approvalSettled, 'the second connection should be waiting on the writer transaction lock').toBe(false)
      await writer.query('COMMIT')
      const approvalResult = await approval
      if (!('error' in approvalResult)) throw new Error('approval did not wait for the attendance writer')
      expect(approvalResult.error).toMatchObject({ code: 'SickLeaveAttendanceConflict' })
      await approver.query('ROLLBACK')
      const refusedRequest = await ownerPool().query<{ status: string }>('SELECT status FROM leave_request WHERE id = $1', [firstRequest.id])
      expect(refusedRequest.rows[0]?.status).toBe('requested')

      // Reverse ordering: approval takes the lock, approves, and commits. The writer waits,
      // then its live recheck creates the measured conflict without voiding the attendance.
      await approver.query('BEGIN')
      await lockPersonSegments(approver, second.person.id)
      await refuseSickLeaveApprovalForAttendance(approver, {
        legalEntityId: second.org.legalEntityId,
        personId: second.person.id,
        fromDate: '2026-05-12',
        toDate: '2026-05-12',
      })
      await approver.query("UPDATE leave_request SET status = 'approved', approved_by = 'G93-CONCURRENCY-APPROVER', decided_at = now() WHERE id = $1", [secondRequest.id])
      await writer.query('BEGIN')
      let writerSettled = false
      const arriving = (async () => {
        await lockPersonSegments(writer, second.person.id)
        await writer.query('UPDATE attendance_record SET voided_by_reattribution = false WHERE id = $1', [secondRecord.rows[0]!.id])
        await runSickLeaveAttendanceConflictWriteCheck({
          tx: writer,
          legalEntityId: second.org.legalEntityId,
          attendanceRecordIds: [secondRecord.rows[0]!.id],
          ctx: CONCURRENCY_CTX,
        })
      })().finally(() => { writerSettled = true })
      await new Promise((resolve) => setTimeout(resolve, 40))
      expect(writerSettled, 'the writer should wait while the approval transaction owns the same lock').toBe(false)
      await approver.query('COMMIT')
      await arriving
      await writer.query('COMMIT')

      const retained = await ownerPool().query<{ voided_by_reattribution: boolean }>(
        'SELECT voided_by_reattribution FROM attendance_record WHERE id = $1', [secondRecord.rows[0]!.id],
      )
      expect(retained.rows[0]?.voided_by_reattribution).toBe(false)
      const queue = await ownerPool().query<{ kind: string; status: string }>(
        `SELECT kind, status FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict' AND person_id = $1 AND subject_ref->>'entry_date' = '2026-05-12' AND status <> 'resolved'`,
        [second.person.id],
      )
      expect(queue.rows).toEqual([{ kind: 'sick_leave_attendance_conflict', status: 'open' }])
    } finally {
      await writer.query('ROLLBACK').catch(() => undefined)
      await approver.query('ROLLBACK').catch(() => undefined)
      writer.release()
      approver.release()
    }
  })
})
