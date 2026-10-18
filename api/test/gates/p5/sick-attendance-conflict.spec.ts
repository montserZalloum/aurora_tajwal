import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedLeaveRequestFixture, seedLeaveTypesFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../../fixtures/p3/index.js'
import { createLeaveRequestService, createLeaveTypeService } from '../../../src/money/payroll/index.js'
import { reconcileSickLeaveAttendanceConflicts } from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { lockPersonSegments } from '../../../src/operations/attendance/index.js'
import { manualPair } from '../../../src/operations/attendance/ingestion/punches.service.js'
import { postAdjustment } from '../../../src/operations/attendance/segments/conflict-resolution.service.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

const CONCURRENCY_CTX: WriteContext = {
  actorId: 'G93-CONCURRENCY',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'G93-CONCURRENCY-REQUEST',
}
const CORRECTION_CTX: WriteContext = {
  actorId: 'G93-T1-CORRECTOR',
  actorRole: 'site_supervisor',
  realm: 'staff',
  requestId: 'G93-T1-CORRECTION',
}

async function ensureActorUser(id: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'p5-fixture') ON CONFLICT (id) DO NOTHING`,
    [id],
  )
}

function correctionScope(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>, actorId = CORRECTION_CTX.actorId): ScopeContext {
  return {
    principal: {
      userAccountId: actorId,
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
}

async function reduceToZero(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>, contractId: string, date: string) {
  await ensureActorUser(CORRECTION_CTX.actorId)
  const { rows } = await ownerPool().query<{ id: string; version: number }>(
    `SELECT id, version FROM attendance_record
      WHERE legal_entity_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND NOT voided_by_reattribution`,
    [month.org.legalEntityId, contractId, date],
  )
  if (!rows[0]) throw new Error(`expected an effective attendance record for ${date}`)
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'G93_SICK_ZERO' })
  const scope = correctionScope(month)
  return postAdjustment(rows[0].id, {
    kind: 'approved_reduction',
    to_seconds: { seconds: 0 },
    reason_code_id: reasonCodeId,
    note: 'تصحيح الساعات المسجلة إلى صفر',
    override_id: null,
    expected_version: rows[0].version,
  }, { ...CORRECTION_CTX, legalEntityId: month.org.legalEntityId }, scope)
}

describe('G-93 · sick leave approval versus payroll attendance', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
    await Promise.all([
      'G93-T1-CORRECTOR',
      'G93-ANNUAL-APPROVER',
      'G93-ZERO-PAY-APPROVER',
      'G93-REST-DAY-APPROVER',
    ].map(ensureActorUser))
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
    expect(response.body.message_ar).toContain('خفّض ساعات الأجر')
    expect(response.body.message_ar).toContain('تصحيح إجازة معتمدة')
    expect(response.body.message_ar).toContain('موافقة مستخدم ثانٍ')
    expect(response.body.message_ar).not.toContain('المسؤول المخوّل')
    expect(response.body.message_en).toContain('correct the approved leave')

    const { rows } = await ownerPool().query<{ status: string; tier_applied: unknown[] }>(
      'SELECT status, tier_applied FROM leave_request WHERE id = $1',
      [request.id],
    )
    expect(rows[0]).toMatchObject({ status: 'requested', tier_applied: [] })

    await reduceToZero(otherContract, otherContract.contract.id, '2026-05-12')
    await reduceToZero(otherContract, otherContract.contract.id, '2026-05-13')
    const retried = await agent.post(`/api/leave-requests/${request.id}/approve`).send({
      note: null, document_key: null, condition_kind: null,
    })
    expect(retried.status, retried.text).toBe(200)
    expect(retried.body.request.status).toBe('approved')
  })

  it('measures positive payable attendance without waiting for a day_classification row', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [12], classify: false, approvalState: 'unsigned',
    })
    const stateBefore = await ownerPool().query<{ payable_seconds: number; classifications: string }>(
      `SELECT ar.payable_seconds,
              (SELECT count(*)::text FROM day_classification dc WHERE dc.attendance_record_id = ar.id) AS classifications
         FROM attendance_record ar
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = '2026-05-12'::date
          AND NOT ar.voided_by_reattribution`,
      [month.contract.id],
    )
    expect(stateBefore.rows[0]).toEqual({ payable_seconds: 28800, classifications: '0' })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    await expect(createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ZERO-PAY-APPROVER', actorRole: 'hr_officer', realm: 'staff',
      requestId: 'G93-UNCLASSIFIED-APPROVAL', legalEntityId: month.org.legalEntityId,
    })).rejects.toMatchObject({ status: 409, code: 'SickLeaveAttendanceConflict' })
    const requestState = await ownerPool().query<{ status: string }>(
      'SELECT status FROM leave_request WHERE id = $1', [request.id],
    )
    expect(requestState.rows[0]?.status).toBe('requested')
  })

  it('refuses annual leave when payroll-effective attendance already covers the date', async () => {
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

    await expect(createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ANNUAL-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-ANNUAL-APPROVAL',
    })).rejects.toMatchObject({ status: 409, code: 'SickLeaveAttendanceConflict' })

    const state = await ownerPool().query<{ status: string; tier_applied: unknown[] }>(
      'SELECT status, tier_applied FROM leave_request WHERE id = $1', [request.id],
    )
    expect(state.rows[0]).toEqual({ status: 'requested', tier_applied: [] })
  })

  it.each([
    { kind: 'annual', typeKey: 'ANNUAL', nameAr: 'إجازة سنوية' },
    { kind: 'other-paid', typeKey: 'OTHER', nameAr: 'إجازة تدريب مدفوعة' },
    { kind: 'bereavement', typeKey: 'BEREAVEMENT', nameAr: 'إجازة وفاة (عزاء)' },
  ])('refuses $kind approval with sorted dates before any entitlement write', async ({ typeKey, nameAr }) => {
    const types = await seedLeaveTypesFixture()
    let leaveTypeId = types[typeKey]
    if (typeKey === 'OTHER') {
      const created = await createLeaveTypeService().create({
        kind: 'other',
        name_ar: nameAr,
        annual_entitlement_days: '0.00',
        accrual_rule: 'none',
        carries_over: false,
        expires_with_contract_year: false,
        balance_cap_days: null,
        requires_document: false,
        direct_grant: false,
        counts_toward_rest_week: true,
        window_kind: 'per_contract_year',
        tiers: [{
          sequence: 1, from_day: 1, to_day: null, pay_percentage: '100.00',
          condition_kind: 'none', condition_evidence_required: false,
        }],
      }, {
        actorId: 'G93-ANNUAL-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-OTHER-TYPE',
      })
      leaveTypeId = created.leave_type.id
    }
    if (!leaveTypeId) throw new Error(`missing leave type for ${typeKey}`)
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [12, 13],
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId,
      from: '2026-05-12', to: '2026-05-13', days: '2.00', status: 'requested',
    })
    const before = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2',
      [month.person.id, leaveTypeId],
    )

    const outcome = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ANNUAL-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: `G93-${typeKey}-APPROVAL`,
    }).then((value) => ({ value }), (error: unknown) => ({ error }))

    expect(outcome).toHaveProperty('error')
    const error = 'error' in outcome ? outcome.error as { status?: number; code?: string; messageAr?: string } : null
    expect(error).toMatchObject({ status: 409, code: 'SickLeaveAttendanceConflict' })
    expect(error?.messageAr).toContain(nameAr)
    expect(error?.messageAr?.indexOf('2026-05-12')).toBeLessThan(error?.messageAr?.indexOf('2026-05-13') ?? -1)

    const after = await ownerPool().query<{ status: string; tier_applied: unknown[] }>(
      'SELECT status, tier_applied FROM leave_request WHERE id = $1', [request.id],
    )
    expect(after.rows[0]).toEqual({ status: 'requested', tier_applied: [] })
    const afterBalance = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2',
      [month.person.id, leaveTypeId],
    )
    expect(afterBalance.rows[0]?.count).toBe(before.rows[0]?.count)
  })

  it('raises one type-named conflict per date when T-1 manual attendance arrives after a paid other request', async () => {
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const typeName = 'إجازة تدريب مدفوعة'
    const created = await createLeaveTypeService().create({
      kind: 'other',
      name_ar: typeName,
      annual_entitlement_days: '0.00',
      accrual_rule: 'none',
      carries_over: false,
      expires_with_contract_year: false,
      balance_cap_days: null,
      requires_document: false,
      direct_grant: false,
      counts_toward_rest_week: true,
      window_kind: 'per_contract_year',
      tiers: [{
        sequence: 1, from_day: 1, to_day: null, pay_percentage: '100.00',
        condition_kind: 'none', condition_evidence_required: false,
      }],
    }, {
      actorId: 'G93-ANNUAL-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-OTHER-T1-TYPE',
    })
    const dates = ['2026-05-12', '2026-05-13']
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: created.leave_type.id,
      from: dates[0]!, to: dates[1]!, days: '2.00', status: 'requested',
    })
    const approval = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ANNUAL-APPROVER', actorRole: 'hr_officer', realm: 'staff',
      requestId: 'G93-OTHER-T1-APPROVAL', legalEntityId: month.org.legalEntityId,
    })
    expect(approval.request.status).toBe('approved')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'G93_OTHER_T1' })
    const { agent } = await app.asStaff()
    for (const date of dates) {
      const response = await agent.post('/api/attendance/manual').send({
        contract_id: month.contract.id, entry_date: date, in_at: '08:00', out_at: '16:00',
        reason_code_id: reasonCodeId, note: 'إثبات الدوام المسجل',
      })
      expect(response.status, response.text).toBe(201)
    }

    const queue = await ownerPool().query<{ date: string; names: string[]; instruction: string }>(
      `SELECT subject_ref->>'entry_date' AS date,
              evidence->'leave_type_names_ar' AS names,
              evidence->>'resolution_instruction_ar' AS instruction
         FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'sick_leave_attendance_conflict'
          AND person_id = $2 AND subject_ref->>'entry_date' = ANY($3::text[]) AND status <> 'resolved'
        ORDER BY date`,
      [month.org.legalEntityId, month.person.id, dates],
    )
    expect(queue.rows).toHaveLength(2)
    expect(queue.rows.map((row) => row.date)).toEqual(dates)
    for (const item of queue.rows) {
      expect(item.names).toContain(typeName)
      expect(item.instruction).toContain(typeName)
      expect(item.instruction).toContain(item.date)
      expect(item.instruction).toContain('شبكة الدوام الشهرية')
      expect(item.instruction).toContain('خفّض ساعات الأجر')
      expect(item.instruction).toContain('تصحيح إجازة معتمدة')
      expect(item.instruction).toContain('موافقة مستخدم ثانٍ')
      expect(item.instruction).not.toContain('المسؤول المخوّل')
    }
  })

  it('raises a conflict when T-1 manual attendance is created after sick leave was approved', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [],
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'G93_T1_MANUAL' })
    const { agent } = await app.asStaff()

    const response = await agent.post('/api/attendance/manual').send({
      contract_id: month.contract.id,
      entry_date: '2026-05-12',
      in_at: '08:00',
      out_at: '16:00',
      reason_code_id: reasonCodeId,
      note: 'إثبات الدوام المسجل',
    })

    expect(response.status, response.text).toBe(201)
    const recordId = response.body.record?.id as string | undefined
    expect(recordId).toBeTruthy()
    const retained = await ownerPool().query<{ payable_seconds: number; voided_by_reattribution: boolean }>(
      'SELECT payable_seconds, voided_by_reattribution FROM attendance_record WHERE id = $1',
      [recordId],
    )
    expect(retained.rows[0]?.payable_seconds).toBeGreaterThan(0)
    expect(retained.rows[0]?.voided_by_reattribution).toBe(false)
    const queue = await ownerPool().query<{ status: string; blocks_close: boolean }>(
      `SELECT status, blocks_close FROM review_queue_item
        WHERE kind = 'sick_leave_attendance_conflict' AND person_id = $1
          AND subject_ref->>'entry_date' = '2026-05-12' AND status <> 'resolved'`,
      [month.person.id],
    )
    expect(queue.rows).toEqual([{ status: 'open', blocks_close: true }])
  })

  it('raises a conflict when the T-1 paste writer creates attendance after sick leave approval', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [],
    })
    await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'approved',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'G93_T1_PASTE' })
    const { agent } = await app.asStaff()
    const preview = await agent.post('/api/attendance/paste').send({
      department: month.department.id,
      period: '2026-05',
      anchor: { employment_contract_id: month.contract.id, day: 12 },
      block: [['08:00-16:00']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(preview.status, preview.text).toBe(200)
    const diffId = preview.body.diff_id as string | undefined
    if (!diffId) throw new Error('T-1 paste preview returned no diff_id')
    const applied = await agent.post(`/api/attendance/paste/${diffId}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: preview.body.totals.change,
    })
    expect(applied.status, applied.text).toBe(200)

    const retained = await ownerPool().query<{ payable_seconds: number; voided_by_reattribution: boolean }>(
      `SELECT payable_seconds, voided_by_reattribution FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = '2026-05-12'::date`,
      [month.contract.id],
    )
    expect(retained.rows).toHaveLength(1)
    expect(retained.rows[0]?.payable_seconds).toBeGreaterThan(0)
    expect(retained.rows[0]?.voided_by_reattribution).toBe(false)
    const queue = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND person_id = $1 AND subject_ref->>'entry_date' = '2026-05-12' AND status <> 'resolved'`,
      [month.person.id],
    )
    expect(queue.rows).toEqual([{ status: 'open' }])
  })

  it('keeps the measured conflict open when T-2 signs the daily sheet', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const world = await seedRoutingWorld(app, ['2026-09-12'])
    await seedLeaveRequestFixture({
      personId: world.person.id, contractId: world.contract.id, leaveTypeId: sickTypeId,
      from: '2026-09-12', to: '2026-09-12', days: '1.00', status: 'approved',
    })
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: world.org.legalEntityId, personIds: [world.person.id],
    }))
    expect(measured.get(world.person.id)).toHaveLength(1)

    const sheet = world.sheets[0]
    if (!sheet) throw new Error('routing fixture did not create a daily sheet')
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
    const sheetState = await ownerPool().query<{ status: string }>(
      'SELECT status FROM daily_sheet WHERE id = $1', [sheet.id],
    )
    expect(sheetState.rows[0]?.status).toBe('supervisor_signed')
    const conflict = await ownerPool().query<{ status: string; blocks_close: boolean }>(
      `SELECT status, blocks_close FROM review_queue_item
        WHERE kind = 'sick_leave_attendance_conflict' AND person_id = $1
          AND subject_ref->>'entry_date' = '2026-09-12' AND status <> 'resolved'`,
      [world.person.id],
    )
    expect(conflict.rows).toEqual([{ status: 'open', blocks_close: true }])
    // The service is also read directly to assert T-2 does not mark or discard the T-7 item.
    const itemId = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND person_id = $1 AND subject_ref->>'entry_date' = '2026-09-12' AND status <> 'resolved'`,
      [world.person.id],
    )
    expect(itemId.rows).toHaveLength(1)
  })

  it('allows sick approval when a real correction has reduced the day to zero payable hours', async () => {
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

    const approved = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-ZERO-PAY-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-ZERO-PAY-APPROVAL',
    })
    expect(approved.request.status).toBe('approved')
  })

  it('allows sick approval when positive payroll attendance is on a rest day', async () => {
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

    const approved = await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, {
      actorId: 'G93-REST-DAY-APPROVER', actorRole: 'hr_officer', realm: 'staff', requestId: 'G93-REST-DAY-APPROVAL',
    })
    expect(approved.request.status).toBe('approved')
    const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
      legalEntityId: month.org.legalEntityId, personIds: [month.person.id],
    }))
    expect(measured.get(month.person.id)).toBeUndefined()
    const queue = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND legal_entity_id = $1 AND person_id = $2 AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id],
    )
    expect(queue.rows).toHaveLength(0)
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

  it.each([
    { typeKey: 'SICK', label: 'sick' },
    { typeKey: 'BEREAVEMENT', label: 'bereavement' },
  ])('serializes $label approval and T-6 pairing services on two connections in both orderings', async ({ typeKey }) => {
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ('p5-fixture', 'staff', 'p5-fixture', 'P5 fixture actor', 'active', 'p5-fixture'),
              ('G93-CONCURRENCY-APPROVER', 'staff', 'g93-concurrency-approver', 'G-93 concurrency approver', 'active', 'p5-fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    const types = await seedLeaveTypesFixture()
    const leaveTypeId = types[typeKey]
    if (!leaveTypeId) throw new Error(`seedLeaveTypesFixture returned no ${typeKey} type`)
    const first = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
    })
    const second = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [], org: first.org,
    })
    const firstRequest = await seedLeaveRequestFixture({
      personId: first.person.id, contractId: first.contract.id, leaveTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const secondRequest = await seedLeaveRequestFixture({
      personId: second.person.id, contractId: second.contract.id, leaveTypeId,
      from: '2026-05-12', to: '2026-05-12', days: '1.00', status: 'requested',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'G93_CONCURRENT_PAIR' })
    const approverCtx = {
      actorId: 'G93-CONCURRENCY-APPROVER', actorRole: 'hr_officer' as const, realm: 'staff' as const,
      requestId: 'G93-CONCURRENT-DECISION', legalEntityId: first.org.legalEntityId,
    }

    async function pairEvidence(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>) {
      const serial = `G93-${month.person.id.slice(-12)}`
      const batch = await seedImportBatchFixture({ siteId: month.org.siteId, windowStart: '2026-05-12', windowEnd: '2026-05-12' })
      const events = await seedPunchEventsFixture(batch.id, [
        {
          sourceRowNo: 1, deviceSerial: serial, rawBadge: serial, punchedAt: ammanInstant('2026-05-12', '08:00'),
          punchState: 'check_in', personId: month.person.id, resolutionStatus: 'resolved',
          resolutionReason: 'matched_identifier', entryDateProvisional: '2026-05-12', cleaningState: 'kept',
        },
        {
          sourceRowNo: 2, deviceSerial: serial, rawBadge: serial, punchedAt: ammanInstant('2026-05-12', '16:00'),
          punchState: 'check_out', personId: month.person.id, resolutionStatus: 'resolved',
          resolutionReason: 'matched_identifier', entryDateProvisional: '2026-05-12', cleaningState: 'kept',
        },
      ], { deviceSiteId: month.org.siteId })
      if (events.events.length !== 2) throw new Error('expected resolved IN and OUT punch evidence')
      return {
        input: { in_event_id: events.events[0]!.id, out_event_id: events.events[1]!.id, reason_code_id: reasonCodeId, note: 'اختبار ربط البصمتين' },
        scope: {
          principal: {
            userAccountId: 'p5-fixture', realm: 'staff' as const, roles: ['site_supervisor'],
            permissions: ['attendance.punch.manage'], legalEntityId: month.org.legalEntityId,
          },
          scopes: [
            { kind: 'legal_entity' as const, ref: month.org.legalEntityId },
            { kind: 'department' as const, ref: month.department.id },
            { kind: 'site' as const, ref: month.org.siteId },
          ],
          asOf: '2026-05-12',
        } satisfies ScopeContext,
        writeCtx: { ...CONCURRENCY_CTX, actorId: 'p5-fixture', legalEntityId: month.org.legalEntityId },
      }
    }
    const firstPair = await pairEvidence(first)
    const secondPair = await pairEvidence(second)
    const approvalInput = { note: null, document_key: null, condition_kind: null }
    const decisionService = createLeaveRequestService()

    let writerHasLock!: () => void
    let releaseWriter!: () => void
    const writerReady = new Promise<void>((resolve) => { writerHasLock = resolve })
    const writerGate = new Promise<void>((resolve) => { releaseWriter = resolve })
    const writerFirst = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      await lockPersonSegments(tx, first.person.id)
      writerHasLock()
      await writerGate
      return manualPair(firstPair.input, firstPair.writeCtx, firstPair.scope)
    })
    await writerReady
    let approvalSettled = false
    const approvalAfterWriter = withTransaction(async () => {
      return decisionService.decide(firstRequest.id, approvalInput, approverCtx)
    }).then((value) => ({ value }), (error: unknown) => ({ error })).finally(() => { approvalSettled = true })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(approvalSettled, 'approval should wait on the real T-6 writer transaction').toBe(false)
    releaseWriter()
    await writerFirst
    const refused = await approvalAfterWriter
    expect(refused).toHaveProperty('error')
    expect('error' in refused ? refused.error : null).toMatchObject({ code: 'SickLeaveAttendanceConflict', status: 409 })
    const firstState = await ownerPool().query<{ status: string; count: string }>(
      `SELECT lr.status, (SELECT count(*)::text FROM attendance_record ar
        WHERE ar.person_id = lr.person_id AND ar.entry_date = '2026-05-12'::date AND NOT ar.voided_by_reattribution) AS count
         FROM leave_request lr WHERE lr.id = $1`, [firstRequest.id],
    )
    expect(firstState.rows[0]).toEqual({ status: 'requested', count: '1' })

    let approvalHasLock!: () => void
    let releaseApproval!: () => void
    const approvalReady = new Promise<void>((resolve) => { approvalHasLock = resolve })
    const approvalGate = new Promise<void>((resolve) => { releaseApproval = resolve })
    const approvalFirst = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      await lockPersonSegments(tx, second.person.id)
      const decision = await decisionService.decide(secondRequest.id, approvalInput, {
        ...approverCtx, legalEntityId: second.org.legalEntityId,
      })
      approvalHasLock()
      await approvalGate
      return decision
    })
    await approvalReady
    let writerSettled = false
    const writerAfterApproval = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      return manualPair(secondPair.input, secondPair.writeCtx, secondPair.scope)
    }).finally(() => { writerSettled = true })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(writerSettled, 'the real writer should wait for the approved decision transaction').toBe(false)
    releaseApproval()
    const approved = await approvalFirst
    await writerAfterApproval
    expect(approved.request.status).toBe('approved')
    const secondState = await ownerPool().query<{ status: string; payable_seconds: number; voided_by_reattribution: boolean }>(
      `SELECT lr.status, ar.payable_seconds, ar.voided_by_reattribution
         FROM leave_request lr JOIN attendance_record ar
           ON ar.person_id = lr.person_id AND ar.entry_date = '2026-05-12'::date
        WHERE lr.id = $1 AND NOT ar.voided_by_reattribution`, [secondRequest.id],
    )
    expect(secondState.rows).toHaveLength(1)
    expect(secondState.rows[0]).toMatchObject({ status: 'approved', voided_by_reattribution: false })
    expect(secondState.rows[0]!.payable_seconds).toBeGreaterThan(0)
    const queue = await ownerPool().query<{ kind: string; status: string }>(
      `SELECT kind, status FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND person_id = $1 AND subject_ref->>'entry_date' = '2026-05-12' AND status <> 'resolved'`,
      [second.person.id],
    )
    expect(queue.rows).toEqual([{ kind: 'sick_leave_attendance_conflict', status: 'open' }])
  })
})
