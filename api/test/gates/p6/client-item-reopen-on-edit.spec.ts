import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/**
 * Re-pinned by PD-650/PD-653/PD-658/PD-657: an external client is a holding
 * station in the full daily-sheet chain; a post-submit edit records a change
 * event and leaves the sheet at that station.
 */

describe('gates/p6 · external client approval uses the sheet path', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('keeps a changed sheet at its client station and records the edit on the instance', async () => {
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
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P6_CLIENT_EDIT_RECHECK' })
    const editor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })
    const { rows: beforeEdit } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    // The editor moves HOURS, not what happened: the day was real and 8 h were credited, and
    // what must go back to the client is 7 h. PD-673 R8 retired `correction` as a payable
    // target and made this an `approved_reduction` on `POST /attendance/{id}/adjustments` —
    // the arm that still carries a `to_seconds` target. R8's base is the day's EFFECTIVE
    // SEGMENT SECONDS, so the world fixture must seed `segmentSeconds: 28_800`: a 25 200 s
    // target measured against the legacy totals-only day (base 0) would be refused.
    const edited = await editor.agent.post(`/api/attendance/${world.records[0]!.id}/adjustments`).send({
      kind: 'approved_reduction',
      to_seconds: { seconds: 25_200 },
      reason_code_id: reasonCodeId,
      note: 'خصم متفق عليه',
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
  })
})
