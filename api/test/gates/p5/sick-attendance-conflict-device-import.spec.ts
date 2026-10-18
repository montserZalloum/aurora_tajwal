import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createLeaveRequestService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { postAdjustment } from '../../../src/operations/attendance/segments/conflict-resolution.service.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import { reconcileSickLeaveAttendanceConflicts } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

const CONFLICT_DATES = ['2026-05-20', '2026-05-21']
const DEVICE_SERIAL = 'G93-DEVICE-RESOLUTION-01'
const DEVICE_BADGE = 'G93-DEVICE-RESOLUTION-BADGE'

type ImportResponse = { batch?: { id?: string } }

describe('G-93 · audited resolution of late device attendance', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it.each([
    { typeKey: 'SICK', label: 'sick' },
    { typeKey: 'ANNUAL', label: 'annual' },
  ])('keeps T-5 punches, clears both $label conflicts through T-1 R8 reductions, prices leave once, and freezes', async ({ typeKey }) => {
    await seedPayrollRuleLayer()
    const types = await seedLeaveTypesFixture()
    const leaveTypeId = types[typeKey]
    if (!leaveTypeId) throw new Error(`seedLeaveTypesFixture returned no ${typeKey} type`)

    const workedDays = Array.from({ length: 31 }, (_, index) => index + 1)
      .filter((day) => new Date(Date.UTC(2026, 4, day)).getUTCDay() !== 5 && ![20, 21].includes(day))
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '400.0000',
      workedDays,
      ssEnrolled: false,
    })
    const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: month.org.siteId })
    await seedIdentifierFixture({
      n: 1,
      personId: month.person.id,
      kind: 'biotime_id',
      value: DEVICE_BADGE,
      scopeSiteId: month.org.siteId,
      scopeDeviceSerial: null,
    })

    const { agent, userAccountId } = await app.asStaff()
    const writeCtx: WriteContext & { legalEntityId: string } = {
      actorId: userAccountId,
      actorRole: 'system',
      realm: 'staff',
      requestId: 'G93-DEVICE-RESOLUTION',
      legalEntityId: month.org.legalEntityId,
    }
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId,
      from: CONFLICT_DATES[0]!,
      to: CONFLICT_DATES[1]!,
      days: '2.00',
      status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null,
      document_key: null,
      condition_kind: null,
    }, { ...writeCtx, actorRole: 'hr_officer' })
    expect(approval.request.status, 'sick leave is approved before any attendance arrives').toBe('approved')

    const file = buildCsvUploadFixture(CONFLICT_DATES.flatMap((date) => [
      { biotime_id: DEVICE_BADGE, date, time: '08:00', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: DEVICE_BADGE, date, time: '16:00', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ]))
    const upload = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', device.id)
      .attach('file', file.buffer, file.filename)
    expect(upload.status, upload.text).toBe(201)
    const batchId = (upload.body as ImportResponse).batch?.id
    if (!batchId) throw new Error('T-5 import returned no batch id')

    const { rows: pendingRecords } = await ownerPool().query<{ id: string; payable_seconds: number }>(
      `SELECT id, payable_seconds FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])
        ORDER BY entry_date`,
      [month.contract.id, CONFLICT_DATES],
    )
    expect(pendingRecords).toHaveLength(2)
    const { rows: queuedRequests } = await ownerPool().query<{ status: string; source_kind: string }>(
      `SELECT status, source_kind FROM classification_request
        WHERE source_ref = $1 OR $1 = ANY(source_refs)`,
      [batchId],
    )
    expect(queuedRequests).toEqual([{ status: 'pending', source_kind: 'import' }])

    await drainClassificationRequests()

    const { rows: deviceRecords } = await ownerPool().query<{
      id: string
      entry_date: string
      payable_seconds: number
      origin: string
      version: number
      voided: boolean
      superseded: string | null
    }>(
      `SELECT ar.id, ar.entry_date::text, ar.payable_seconds,
              (SELECT pp.origin FROM punch_pair pp
                WHERE pp.person_id = ar.person_id
                  AND pp.employment_contract_id = ar.employment_contract_id
                  AND pp.entry_date = ar.entry_date AND pp.import_batch_id = $3
                  AND pp.superseded_by_pair_id IS NULL
                ORDER BY pp.in_at LIMIT 1) AS origin,
              ar.version, ar.voided_by_reattribution AS voided,
              (SELECT pp.superseded_by_pair_id FROM punch_pair pp
                WHERE pp.person_id = ar.person_id
                  AND pp.employment_contract_id = ar.employment_contract_id
                  AND pp.entry_date = ar.entry_date AND pp.import_batch_id = $3
                  AND pp.superseded_by_pair_id IS NOT NULL
                ORDER BY pp.in_at LIMIT 1) AS superseded
         FROM attendance_record ar
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = ANY($2::date[])
        ORDER BY ar.entry_date`,
      [month.contract.id, CONFLICT_DATES, batchId],
    )
    expect(deviceRecords, JSON.stringify(deviceRecords)).toHaveLength(2)
    expect(deviceRecords.map((row) => row.entry_date)).toEqual(CONFLICT_DATES)
    expect(deviceRecords.every((row) => !row.voided && row.superseded === null)).toBe(true)
    expect(deviceRecords.every((row) => row.origin === 'device' && row.payable_seconds === 28_800), JSON.stringify(deviceRecords)).toBe(true)
    expect(await ownerPool().query(
      `SELECT id FROM classification_request WHERE source_ref = $1 AND status = 'complete'`, [batchId],
    ).then((result) => result.rows)).toHaveLength(1)

    const { rows: conflicts } = await ownerPool().query<{
      id: string; date: string; status: string; blocks_close: boolean
    }>(
      `SELECT id, subject_ref->>'entry_date' AS date, status, blocks_close
         FROM review_queue_item
        WHERE kind = 'sick_leave_attendance_conflict' AND person_id = $1
          AND subject_ref->>'entry_date' = ANY($2::text[])
        ORDER BY date`,
      [month.person.id, CONFLICT_DATES],
    )
    expect(conflicts).toHaveLength(2)
    expect(conflicts.map((item) => item.date)).toEqual(CONFLICT_DATES)
    expect(conflicts.every((item) => item.status === 'open' && item.blocks_close)).toBe(true)

    const correctionScope: ScopeContext = {
      principal: {
        userAccountId,
        realm: 'staff',
        roles: ['site_supervisor'],
        permissions: ['attendance.adjustment.create'],
        legalEntityId: month.org.legalEntityId,
      },
      scopes: [
        { kind: 'legal_entity', ref: month.org.legalEntityId },
        { kind: 'department', ref: month.department.id },
        { kind: 'site', ref: month.org.siteId },
      ],
      asOf: '2026-05-31',
    }
    const reasonCodeId = await seedReasonCode({
      domain: 'attendance_correction',
      code: 'G93_DEVICE_APPROVED_ZERO',
    })
    for (const record of deviceRecords) {
      await postAdjustment(record.id, {
        kind: 'approved_reduction',
        to_seconds: { seconds: 0 },
        reason_code_id: reasonCodeId,
        note: 'تصحيح الساعات المعتمدة مع إبقاء البصمات محفوظة',
        override_id: null,
        expected_version: record.version,
      }, writeCtx, correctionScope)
    }

    const { rows: resolved } = await ownerPool().query<{ id: string; status: string; resolution_kind: string | null }>(
      `SELECT id, status, resolution_kind FROM review_queue_item
        WHERE id = ANY($1::text[]) ORDER BY id`,
      [conflicts.map((item) => item.id)],
    )
    expect(resolved).toHaveLength(2)
    expect(resolved.every((item) => item.status === 'resolved' && item.resolution_kind === 'condition_cleared'))
      .toBe(true)
    const { rows: adjustments } = await ownerPool().query<{
      id: string; attendance_record_id: string; kind: string; to_seconds: number; note: string
    }>(
      `SELECT id, attendance_record_id, kind, to_seconds, note FROM attendance_adjustment
        WHERE attendance_record_id = ANY($1::text[]) ORDER BY attendance_record_id`,
      [deviceRecords.map((record) => record.id)],
    )
    expect(adjustments).toHaveLength(2)
    expect(adjustments.every((row) => row.kind === 'approved_reduction' && row.to_seconds === 0 && row.note.length > 0))
      .toBe(true)
    const auditRows = await ownerPool().query(
      `SELECT id FROM audit_event WHERE entity_type = 'attendance_adjustment'
        AND action = 'create' AND entity_id = ANY($1::text[])`,
      [adjustments.map((row) => row.id)],
    )
    expect(auditRows.rows).toHaveLength(2)
    const evidence = await ownerPool().query<{ events: number; pairs: number; retained_records: number }>(
      `SELECT
         (SELECT count(*)::int FROM punch_event WHERE import_batch_id = $1) AS events,
         (SELECT count(*)::int FROM punch_pair WHERE import_batch_id = $1 AND origin = 'device'
           AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL) AS pairs,
         (SELECT count(*)::int FROM attendance_record WHERE id = ANY($2::text[])
           AND NOT voided_by_reattribution AND payable_seconds = 0) AS retained_records`,
      [batchId, deviceRecords.map((record) => record.id)],
    )
    expect(evidence.rows[0]).toEqual({ events: 4, pairs: 2, retained_records: 2 })

    // The late imported dates use the existing attendance approval workflow before payroll starts.
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const payroll = createPayrollRunService()
    const started = await payroll.start({ accounting_period_id: period.id, version_kind: 'payment' }, writeCtx)
    const { rows: pricedLines } = await ownerPool().query<{
      line_type: string; amount: string; leave_type_id: string | null; attendance_record_id: string | null
    }>(
      `SELECT line_type, amount::text, leave_type_id, attendance_record_id
         FROM payslip_line
        WHERE payslip_id = (SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2)
        ORDER BY line_type, id`,
      [started.run_id, month.person.id],
    )
    const leaveLines = pricedLines.filter((line) => line.line_type === 'leave_pay' && line.leave_type_id === leaveTypeId)
    expect(leaveLines).toHaveLength(1)
    // Both seed tiers are 100% for these days: 2 × 8 h × 400 ÷ 248 = 25.806451…; as the
    // final line of the person-month's basic+leave
    // entitlement it also carries the basic line's 4-dp truncation remainder (PD-767, G-91).
    expect(leaveLines[0]?.amount).toBe('25.8065')
    const overlappingBasic = await ownerPool().query(
      `SELECT id FROM payslip_line
        WHERE payslip_id = (SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2)
          AND line_type = 'basic' AND attendance_record_id = ANY($3::text[])`,
      [started.run_id, month.person.id, deviceRecords.map((record) => record.id)],
    )
    expect(overlappingBasic.rows, 'basic attendance pay is absent on the two R8-reduced dates').toHaveLength(0)
    await expect(payroll.freeze(started.run_id, {
      reason: 'اعتماد نسخة الدفع بعد تصحيح ساعات الحضور',
    }, writeCtx)).resolves.toMatchObject({ run_id: started.run_id, frozen: true, status: 'frozen' })
  })

  it('measures an approved annual request after duplicate T-5 import and repeated rechecks only once per date', async () => {
    await seedPayrollRuleLayer()
    const types = await seedLeaveTypesFixture()
    const annualTypeId = types.ANNUAL
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL type')
    const dates = ['2026-05-20', '2026-05-21']
    const workedDays = Array.from({ length: 31 }, (_, index) => index + 1)
      .filter((day) => new Date(Date.UTC(2026, 4, day)).getUTCDay() !== 5 && ![20, 21].includes(day))
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '400.0000', workedDays,
    })
    const serial = 'G93-ANNUAL-DEVICE-01'
    const badge = 'G93-ANNUAL-DEVICE-BADGE'
    const device = await ensureDeviceFixture(serial, { siteId: month.org.siteId })
    await seedIdentifierFixture({
      n: 1, personId: month.person.id, kind: 'biotime_id', value: badge,
      scopeSiteId: month.org.siteId, scopeDeviceSerial: null,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: annualTypeId,
      from: dates[0]!, to: dates[1]!, days: '2.00', status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ANNUAL-T5-APPROVER', actorRole: 'hr_officer', realm: 'staff',
      requestId: 'G93-ANNUAL-T5-APPROVAL', legalEntityId: month.org.legalEntityId,
    })
    expect(approval.request.status).toBe('approved')

    const file = buildCsvUploadFixture(dates.flatMap((date) => [
      { biotime_id: badge, date, time: '08:00', punch_state: 'Check In', serial },
      { biotime_id: badge, date, time: '16:00', punch_state: 'Check Out', serial },
    ]))
    const { agent } = await app.asStaff()
    const upload = () => agent.post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', device.id)
      .attach('file', file.buffer, file.filename)
    const first = await upload()
    expect(first.status, first.text).toBe(201)
    const firstBatch = (first.body as ImportResponse).batch?.id
    if (!firstBatch) throw new Error('first annual T-5 import returned no batch id')
    await drainClassificationRequests()

    const duplicate = await upload()
    expect(duplicate.status, duplicate.text).toBe(200)
    expect((duplicate.body as { result?: string }).result).toBe('duplicate')
    const duplicateBatch = (duplicate.body as ImportResponse).batch?.id
    if (!duplicateBatch) throw new Error('duplicate annual T-5 import returned no batch id')
    await drainClassificationRequests()
    for (let count = 0; count < 2; count += 1) {
      await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
        legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
      }))
    }

    const retained = await ownerPool().query<{ dates: string[]; records: number; events: number }>(
      `SELECT array_agg(DISTINCT ar.entry_date::text ORDER BY ar.entry_date::text) AS dates,
              count(DISTINCT ar.id)::int AS records,
              (SELECT count(*)::int FROM punch_event WHERE import_batch_id = ANY($2::text[])) AS events
         FROM attendance_record ar
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = ANY($3::date[])
          AND NOT ar.voided_by_reattribution`,
      [month.contract.id, [firstBatch, duplicateBatch], dates],
    )
    expect(retained.rows[0]).toEqual({ dates, records: 2, events: 4 })
    const queue = await ownerPool().query<{ dates: string[]; count: number }>(
      `SELECT array_agg(q.subject_ref->>'entry_date' ORDER BY q.subject_ref->>'entry_date') AS dates,
              count(*)::int AS count
         FROM review_queue_item q
        WHERE q.legal_entity_id = $1 AND q.kind = 'sick_leave_attendance_conflict'
          AND q.person_id = $2 AND q.status <> 'resolved' AND q.subject_ref->>'entry_date' = ANY($3::text[])`,
      [month.org.legalEntityId, month.person.id, dates],
    )
    expect(queue.rows[0]).toEqual({ dates, count: 2 })
  })
})
