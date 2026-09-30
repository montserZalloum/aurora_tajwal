import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/**
 * Re-pinned by PD-650/PD-653: an attendance client approval is a holding path
 * step on the daily sheet; legacy client_approval items are not written.
 * Edit reconciliation is handled by the changed-after-submit ledger in phase 4.
 */

describe('gates/p6 · attendance client approval uses the sheet path', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('routes the sheet through its client station without creating a client_approval row', async () => {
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
