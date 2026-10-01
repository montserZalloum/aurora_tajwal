import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/**
 * Re-pinned by PD-650/PD-653/PD-658: an attendance client approval is a
 * holding path step on the daily sheet; a post-submit edit records a change
 * event and leaves the sheet at the same external station. Legacy
 * client_approval items are not written.
 */

describe('gates/p6 · attendance client approval uses the sheet path', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('keeps a changed sheet at its client station without creating a client_approval row', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    const { rows: atClient } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(atClient[0]).toEqual({ state: 'at_station', current_station_id: world.final.id })
    const { rows: beforeAction } = await ownerPool().query(
      `SELECT ca.id FROM client_approval ca JOIN attendance_record ar ON ar.id = ca.attendance_record_id
        WHERE ar.department_id = $1 AND ar.entry_date = $2::date`,
      [world.org.openDepartmentId, sheet.entryDate],
    )
    expect(beforeAction).toEqual([])

    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P6_CLIENT_EDIT_RECHECK' })
    const editor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })
    const { rows: beforeEdit } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    const edited = await editor.agent.put(`/api/attendance/${world.records[0]!.id}`).send({
      kind: 'correction',
      to_seconds: { seconds: 25_200 },
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: beforeEdit[0]!.version,
    })
    expect(edited.status, edited.text).toBe(200)

    const { rows: afterChange } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(afterChange[0]).toEqual({ state: 'at_station', current_station_id: world.final.id })
    const clientView = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(clientView.status, clientView.text).toBe(200)
    expect(clientView.body.change_events).toContainEqual(expect.objectContaining({
      event_type: 'changed_after_submit',
      rows: [expect.objectContaining({
        attendance_record_id: world.records[0]!.id,
        before: expect.objectContaining({ payable_seconds: 28_800 }),
        after: expect.objectContaining({ payable_seconds: 25_200 }),
      })],
    }))

    const act = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(act.status, act.text).toBe(200)
    const { rows: afterAction } = await ownerPool().query(
      `SELECT ca.id FROM client_approval ca JOIN attendance_record ar ON ar.id = ca.attendance_record_id
        WHERE ar.department_id = $1 AND ar.entry_date = $2::date`,
      [world.org.openDepartmentId, sheet.entryDate],
    )
    expect(afterAction).toEqual([])
  })
})
