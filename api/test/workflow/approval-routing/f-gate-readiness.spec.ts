import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedDailySheetFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { seedRoutingWorld } from './fixtures.js'

const CLASSIFICATION_CONTEXT = {
  actorId: 'daily-sheet-readiness-spec', actorRole: 'system', realm: 'staff', requestId: 'daily-sheet-readiness-spec',
} as const

describe('F · daily-sheet readiness gate', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('refuses a direct sign while rest-day work is unresolved, then allows it after acceptance', async () => {
    // 1 September 2026 is Tuesday. This fixture rests Tuesdays, so the attendance row is a
    // real, person-attributed rest-day item and not an artificial toggle of derived state.
    const world = await seedRoutingWorld(app, ['2026-09-01'], { restWeekdays: [2] })
    const sheet = world.sheets[0]!
    const readinessUrl = `/api/daily-sheets/readiness?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`
    const blocked = await world.preparer.agent.get(readinessUrl)

    expect(blocked.status, blocked.text).toBe(200)
    expect(blocked.body).toMatchObject({ ready: false, date: sheet.entryDate })
    expect(blocked.body.blockers).toContainEqual(expect.objectContaining({
      kind: 'out_of_roster_not_accepted',
      employee: expect.objectContaining({ id: world.person.id, display_name: expect.any(String) }),
      day: sheet.entryDate,
      resolution: expect.objectContaining({ href: expect.stringContaining('/attendance/daily-sheet?') }),
    }))

    // The API call itself is the bypass attempt: browser controls cannot be responsible for
    // this refusal. The sign leaves the daily-sheet and approval chain untouched.
    const refused = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body).toMatchObject({
      code: 'DailySheetNotReady',
      details: { date: sheet.entryDate, blockers: [expect.objectContaining({ kind: 'out_of_roster_not_accepted' })] },
    })
    const { rows: beforeResolve } = await ownerPool().query<{ status: string; count: number }>(
      `SELECT ds.status,
              (SELECT count(*)::int FROM approval_instance ai WHERE ai.daily_sheet_id = ds.id) AS count
         FROM daily_sheet ds WHERE ds.id = $1`, [sheet.id],
    )
    expect(beforeResolve[0]).toEqual({ status: 'open', count: 0 })

    const accepted = await world.preparer.agent.post(`/api/attendance/${world.records[0]!.id}/accept-out-of-roster`).send({
      reason_code_id: null, note: null,
    })
    expect(accepted.status, accepted.text).toBe(200)
    const ready = await world.preparer.agent.get(readinessUrl)
    expect(ready.status, ready.text).toBe(200)
    expect(ready.body).toMatchObject({ ready: true, blockers: [] })

    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
  })

  it('reclassifies a corrected T-2 cell synchronously before the preparer signs', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { n: 83 })
    const sheet = world.sheets[0]!
    const record = world.records[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'GATE_SYNC_CLASSIFY' })
    const editor = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
        { kind: 'department', ref: world.org.openDepartmentId },
      ],
      permissions: ['attendance.adjustment.create', 'attendance.attendance_record.manage'],
    })
    const { rows: versions } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [record.id],
    )

    const edited = await editor.agent.put(`/api/attendance/${record.id}/segments`).send({
      segments: [{ in_at: '09:00', out_at: '17:00' }],
      reason_code_id: reasonCodeId,
      note: null,
      expected_version: versions[0]!.version,
    })
    expect(edited.status, edited.text).toBe(200)

    const readiness = await world.preparer.agent.get('/api/daily-sheets/readiness').query({
      department_id: world.org.openDepartmentId,
      date: sheet.entryDate,
    })
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body).toMatchObject({ ready: true, blockers: [] })
    const { rows: pending } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_request
        WHERE legal_entity_id = $1 AND scope_ref IN ($2, $3) AND period = '2026-09'
          AND status = 'pending'`,
      [world.org.legalEntityId, world.org.openDepartmentId, record.id],
    )
    expect(pending).toEqual([{ count: 0 }])
    const { rows: completedRuns } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_run
        WHERE legal_entity_id = $1 AND trigger_kind = 'attendance_change'
          AND scope_kind = 'record' AND scope_ref = $2 AND status = 'complete'`,
      [world.org.legalEntityId, record.id],
    )
    expect(completedRuns[0]?.count).toBeGreaterThan(0)

    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
  })

  it('includes an active contract whose day record belongs to the sheet department', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'])
    const recordDepartmentId = ulid()
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
       SELECT $1, legal_entity_id, site_id, $2, 'قسم سجل حضور', '2026-01-01', 'readiness-spec'
         FROM department WHERE id = $3`,
      [recordDepartmentId, `GATE-${recordDepartmentId.slice(-8)}`, world.org.openDepartmentId],
    )
    await ownerPool().query(
      'UPDATE attendance_record SET department_id = $2 WHERE id = $1',
      [world.records[0]!.id, recordDepartmentId],
    )
    await ownerPool().query('DELETE FROM day_classification WHERE attendance_record_id = $1', [world.records[0]!.id])
    await seedDailySheetFixture({
      departmentId: recordDepartmentId,
      siteId: world.org.siteId,
      sheetDate: world.records[0]!.entryDate,
    })

    const readiness = await world.preparer.agent.get('/api/daily-sheets/readiness').query({
      department_id: recordDepartmentId,
      date: world.records[0]!.entryDate,
    })
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body).toMatchObject({
      ready: false,
      blockers: [expect.objectContaining({
        kind: 'classification_missing',
        employee: expect.objectContaining({ id: world.person.id }),
      })],
    })
  })

  it('rechecks readiness at the final client station and refuses an older unready signed sheet', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    // Simulate a classification becoming stale after submit. The client station must re-read
    // the same gate and cannot complete an older in-flight sheet.
    await ownerPool().query(
      `UPDATE day_classification
          SET actual_seconds = actual_seconds + 60,
              basic_seconds = basic_seconds + 60
        WHERE attendance_record_id = $1`, [world.records[0]!.id],
    )
    const clientAct = () => world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    const staleRefusal = await clientAct()
    expect(staleRefusal.status, staleRefusal.text).toBe(409)
    expect(staleRefusal.body.details.blockers).toContainEqual(expect.objectContaining({ kind: 'classification_stale' }))
    const { rows: waiting } = await ownerPool().query<{ state: string; status: string }>(
      `SELECT ai.state, ds.status FROM approval_instance ai JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id
        WHERE ai.daily_sheet_id = $1 AND ai.state <> 'superseded'`, [sheet.id],
    )
    expect(waiting).toEqual([{ state: 'at_station', status: 'supervisor_signed' }])

  })

  it('drains a pending day classification before readiness and sign', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'])
    const sheet = world.sheets[0]!
    const requestId = ulid()
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
          source_ref, source_refs)
       VALUES ($1, $2, 'department', $3, '2026-09', 'manual', ARRAY['manual']::text[], $4, ARRAY[$4]::text[])`,
      [requestId, world.org.legalEntityId, world.org.openDepartmentId, `readiness-${requestId}`],
    )

    const readiness = await world.preparer.agent.get('/api/daily-sheets/readiness').query({
      department_id: world.org.openDepartmentId,
      date: sheet.entryDate,
    })
    expect(readiness.status, readiness.text).toBe(200)
    expect(readiness.body).toMatchObject({ ready: true, blockers: [] })
    const { rows: requests } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM classification_request WHERE id = $1', [requestId],
    )
    expect(requests).toEqual([{ status: 'complete' }])

    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
  })

  it('drains a pending day classification in the sign request itself', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { n: 84 })
    const sheet = world.sheets[0]!
    const requestId = ulid()
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
          source_ref, source_refs)
       VALUES ($1, $2, 'department', $3, '2026-09', 'manual', ARRAY['manual']::text[], $4, ARRAY[$4]::text[])`,
      [requestId, world.org.legalEntityId, world.org.openDepartmentId, `sign-readiness-${requestId}`],
    )

    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
    const { rows: requests } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM classification_request WHERE id = $1', [requestId],
    )
    expect(requests).toEqual([{ status: 'complete' }])
  })

  it('allows a ready client approval and keeps final attendance immutable', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    const sheet = world.sheets[0]!
    const editor = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
        { kind: 'department', ref: world.org.openDepartmentId },
      ],
      permissions: ['attendance.adjustment.create', 'attendance.attendance_record.manage'],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'GATE_AFTER_CLIENT' })
    const pasteBeforeApproval = await editor.agent.post('/api/attendance/paste').send({
      department: world.org.openDepartmentId,
      period: '2026-09',
      anchor: { employment_contract_id: world.contract.id, day: Number(sheet.entryDate.slice(-2)) },
      block: [['09:00-17:00']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(pasteBeforeApproval.status, pasteBeforeApproval.text).toBe(200)
    expect(pasteBeforeApproval.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: sheet.entryDate, status: 'change' }),
    ]))

    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
    const approved = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(approved.status, approved.text).toBe(200)
    const { rows: finalState } = await ownerPool().query<{ state: string; status: string; payable_seconds: number }>(
      `SELECT ai.state, ds.status, ar.payable_seconds
         FROM approval_instance ai
         JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id
         JOIN attendance_record ar ON ar.id = $2
        WHERE ai.daily_sheet_id = $1 AND ai.state <> 'superseded'`, [sheet.id, world.records[0]!.id],
    )
    expect(finalState).toHaveLength(1)
    expect(finalState[0]?.state).toBe('completed')
    expect(finalState[0]?.status).toBe('supervisor_signed')

    const applyAfterApproval = await editor.agent.post(`/api/attendance/paste/${pasteBeforeApproval.body.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: 1,
    })
    expect(applyAfterApproval.status).toBe(409)
    expect(applyAfterApproval.body.code).toBe('DailySheetImmutable')

    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    const mutation = await editor.agent.put(`/api/attendance/${world.records[0]!.id}/segments`).send({
      segments: [{ in_at: '08:00', out_at: '17:00' }],
      reason_code_id: reasonCodeId,
      note: null,
      expected_version: versionRows[0]!.version,
    })
    expect(mutation.status, mutation.text).toBe(409)
    expect(mutation.body.code).toBe('DailySheetImmutable')

    const manualEntry = await editor.agent.post('/api/attendance/manual').send({
      contract_id: world.contract.id,
      entry_date: sheet.entryDate,
      segments: [{ in_at: '08:00', out_at: '17:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(manualEntry.status).toBe(409)
    expect(manualEntry.body.code).toBe('DailySheetImmutable')

    const acceptance = await editor.agent.post(`/api/attendance/${world.records[0]!.id}/accept-out-of-roster`).send({
      reason_code_id: null,
      note: null,
    })
    expect(acceptance.status).toBe(409)
    expect(acceptance.body.code).toBe('DailySheetImmutable')

    const paste = await editor.agent.post('/api/attendance/paste').send({
      department: world.org.openDepartmentId,
      period: '2026-09',
      anchor: { employment_contract_id: world.contract.id, day: Number(sheet.entryDate.slice(-2)) },
      block: [['09:00-17:00']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(paste.status, paste.text).toBe(200)
    expect(paste.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        date: sheet.entryDate,
        status: 'invalid',
        refusal_codes: expect.arrayContaining(['DailySheetImmutable']),
      }),
    ]))

    const adjustment = await editor.agent.post(`/api/attendance/${world.records[0]!.id}/adjustments`).send({
      kind: 'discretion',
      to_seconds: { seconds: finalState[0]!.payable_seconds + 60 },
      reason_code_id: reasonCodeId,
      note: 'محاولة تعديل بعد الاعتماد النهائي',
      override_id: null,
      expected_version: versionRows[0]!.version,
    })
    expect(adjustment.status).toBe(409)
    expect(adjustment.body.code).toBe('DailySheetImmutable')

    // Model an unresolved pre-gate item on a completed day through the fixture's owner pool.
    const queueItem = await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: world.contract.id, entry_date: sheet.entryDate },
      period: '2026-09',
      departmentId: world.org.openDepartmentId,
      siteId: world.org.siteId,
      personId: world.person.id,
      blocksClose: true,
    })
    const queueActor = await app.asStaffWith(['attendance.queue.manage'])
    const queueResolution = await queueActor.agent.post(`/api/review-queue/${queueItem.id}/resolve`).send({
      resolution_kind: 'accepted_unauthorised',
    })
    expect(queueResolution.status).toBe(409)
    expect(queueResolution.body.code).toBe('DailySheetImmutable')
    const { rows: afterMutation } = await ownerPool().query<{ version: number; payable_seconds: number }>(
      'SELECT version, payable_seconds FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    expect(afterMutation).toEqual([{ version: versionRows[0]!.version, payable_seconds: finalState[0]!.payable_seconds }])

    const gridReader = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [
        { kind: 'department', ref: world.org.openDepartmentId },
        { kind: 'legal_entity', ref: world.org.legalEntityId },
      ],
      permissions: ['attendance.attendance_record.read'],
    })
    const grid = await gridReader.agent.get('/api/attendance/grid').query({
      department: world.org.openDepartmentId, period: '2026-09',
    })
    expect(grid.status, grid.text).toBe(200)
    const row = grid.body.groups.flatMap((group: { rows: Array<{ employment_contract_id: string; cells: Array<{ date: string; locked: boolean }> }> }) => group.rows)
      .find((candidate: { employment_contract_id: string }) => candidate.employment_contract_id === world.contract.id)
    expect(row?.cells.find((cell: { date: string }) => cell.date === sheet.entryDate)?.locked,
      'the approved client sheet remains locked in the grid').toBe(true)
  })

  it('unlocks the grid only while an internal returned-station grant is active', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'])
    const sheet = world.sheets[0]!
    const gridReader = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [
        { kind: 'department', ref: world.org.openDepartmentId },
        { kind: 'legal_entity', ref: world.org.legalEntityId },
      ],
      permissions: ['attendance.attendance_record.read'],
    })
    const readCellLock = async () => {
      const response = await gridReader.agent.get('/api/attendance/grid').query({
        department: world.org.openDepartmentId, period: '2026-09',
      })
      expect(response.status, response.text).toBe(200)
      const row = response.body.groups.flatMap((group: { rows: Array<{ employment_contract_id: string; cells: Array<{ date: string; locked: boolean }> }> }) => group.rows)
        .find((candidate: { employment_contract_id: string }) => candidate.employment_contract_id === world.contract.id)
      return row?.cells.find((cell: { date: string }) => cell.date === sheet.entryDate)?.locked
    }

    const sent = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sent.status, sent.text).toBe(200)
    expect(await readCellLock(), 'a sheet waiting at a non-returned station remains locked').toBe(true)

    const returnReason = await seedReasonCode({ domain: 'workflow', code: 'GATE_INTERNAL_RETURN' })
    const returned = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: returnReason, note: null,
    })
    expect(returned.status, returned.text).toBe(200)
    expect(await readCellLock(), 'the active internal return grant unlocks the grid cell').toBe(false)

    const attendanceReason = await seedReasonCode({ domain: 'attendance_correction', code: 'GATE_RETURNED_EDIT' })
    const { rows: versions } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    const edit = await world.preparer.agent.put(`/api/attendance/${world.records[0]!.id}/segments`).send({
      segments: [{ in_at: '09:00', out_at: '17:00' }],
      reason_code_id: attendanceReason,
      note: null,
      expected_version: versions[0]!.version,
    })
    expect(edit.status, edit.text).toBe(200)

    // Segment changes make the prior classification stale. Refresh it before resubmitting,
    // because the readiness rule still applies to the returned cycle.
    await createClassificationRunner().run(
      { scope: 'person', ref: world.person.id, period: '2026-09' },
      CLASSIFICATION_CONTEXT,
    )
    const resubmitted = await world.preparer.agent.post(`/api/approvals/${world.origin.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [world.final.id],
    })
    expect(resubmitted.status, resubmitted.text).toBe(200)
    expect(await readCellLock(), 'the return grant ends when the sheet leaves the returned state').toBe(true)
  })
})
