import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/**
 * Re-pinned by PD-658: a meaningful edit after completion supersedes the
 * completed instance, retains its approved evidence, and starts cycle + 1 at
 * the chain's preparer. Attendance record status is not the workflow source.
 */

describe('gates/p6 · PD-658 completed sheet change restarts the approval instance', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('keeps completed evidence and returns the changed sheet to its preparer', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const approve = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(approve.status, approve.text).toBe(200)

    const { rows: instance } = await ownerPool().query<{
      id: string
      cycle: number
      state: string
      submitted_fingerprint: string
      approved_fingerprint: string | null
      completed_at: Date | null
      current_station_id: string | null
    }>(
      'SELECT id, cycle, state, submitted_fingerprint, approved_fingerprint, completed_at, current_station_id ' +
        'FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instance[0]?.state).toBe('completed')
    expect(instance[0]?.approved_fingerprint).toBe(instance[0]?.submitted_fingerprint)
    const { rows: snapshots } = await ownerPool().query<{ action_id: string; fingerprint: string }>(
      `SELECT snapshot.action_id, snapshot.fingerprint FROM approval_sheet_snapshot snapshot
        JOIN approval_instance ai ON ai.id = snapshot.instance_id
        WHERE ai.daily_sheet_id = $1 ORDER BY snapshot.captured_at, snapshot.action_id`,
      [sheet.id],
    )
    expect(snapshots).toHaveLength(2)
    expect(snapshots.every((snapshot) => snapshot.fingerprint === instance[0]?.submitted_fingerprint)).toBe(true)

    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P6_REOPEN_ON_EDIT' })
    const editor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })
    const { rows: beforeEdit } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    // The submitter is a site_supervisor who moves HOURS, not what happened: the day was real
    // and 8 h were credited, and what the sheet must go back for is 7 h. PD-673 R8 retired
    // `correction` as a payable target and made this an `approved_reduction` on
    // `POST /attendance/{id}/adjustments` — the arm that still carries a `to_seconds` target.
    // ITS BASE IS THE DAY'S EFFECTIVE SEGMENT SECONDS (R8), which is also why the world
    // fixture must seed `segmentSeconds: 28_800`: a 25 200 s target measured against the
    // legacy totals-only day (base 0) would be refused as a target ABOVE the base.
    const edited = await editor.agent.post(`/api/attendance/${world.records[0]!.id}/adjustments`).send({
      kind: 'approved_reduction',
      to_seconds: { seconds: 25_200 },
      reason_code_id: reasonCodeId,
      note: 'خصم متفق عليه',
      override_id: null,
      expected_version: beforeEdit[0]!.version,
    })
    expect(edited.status, edited.text).toBe(200)

    const { rows: cycles } = await ownerPool().query<{
      id: string
      cycle: number
      state: string
      current_station_id: string | null
      submitted_fingerprint: string
      approved_fingerprint: string | null
      completed_at: Date | null
    }>(
      'SELECT id, cycle, state, current_station_id, submitted_fingerprint, approved_fingerprint, completed_at ' +
        'FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(cycles).toHaveLength(2)
    expect(cycles[0]).toMatchObject({
      id: instance[0]!.id,
      cycle: 1,
      state: 'superseded',
      submitted_fingerprint: instance[0]!.submitted_fingerprint,
      approved_fingerprint: instance[0]!.approved_fingerprint,
    })
    expect(cycles[0]?.completed_at).not.toBeNull()
    expect(cycles[1]).toMatchObject({
      cycle: 2,
      state: 'returned',
      current_station_id: world.origin.id,
      approved_fingerprint: null,
      completed_at: null,
    })
    expect(cycles[1]?.submitted_fingerprint).not.toBe(cycles[0]?.approved_fingerprint)

    const preparerView = await world.preparer.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(preparerView.status, preparerView.text).toBe(200)
    expect(preparerView.body.change_events).toContainEqual(expect.objectContaining({
      event_type: 'change_reconciled',
      reason_ar: 'تغيّر بعد اكتمال الاعتماد',
      rows: [expect.objectContaining({
        attendance_record_id: world.records[0]!.id,
        before: expect.objectContaining({ payable_seconds: 28_800 }),
        after: expect.objectContaining({ payable_seconds: 25_200 }),
      })],
    }))
  })
})
