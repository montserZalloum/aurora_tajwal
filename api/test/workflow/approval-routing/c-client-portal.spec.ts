import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedClientRepActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from './fixtures.js'

describe('C · external client portal acts on daily-sheet approvals', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('lists the sheet at the linked client station and approves through the shared engine without legacy client items', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const portal = await world.approver.agent.get(
      `/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`,
    )
    expect(portal.status, portal.text).toBe(200)
    expect(portal.body.sheets).toContainEqual(expect.objectContaining({
      daily_sheet_id: sheet.id,
      state: 'at_station',
      current_station_id: world.final.id,
      at_client_station: true,
      worker_count: 1,
    }))
    expect(portal.body.rows).toHaveLength(1)
    expect(portal.body.pending_count).toBe(1)
    expect(portal.body.station_id).toBe(world.final.id)

    const read = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(read.status, read.text).toBe(200)
    expect(read.body.current_station_id).toBe(world.final.id)
    expect(read.body.workers).toHaveLength(1)

    const act = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(act.status, act.text).toBe(200)
    const { rows: legacyItems } = await ownerPool().query(
      `SELECT ca.id FROM client_approval ca JOIN attendance_record ar ON ar.id = ca.attendance_record_id
        WHERE ar.department_id = $1 AND ar.entry_date = $2::date`,
      [world.org.openDepartmentId, sheet.entryDate],
    )
    expect(legacyItems).toEqual([])
  })

  it('batch acts on several client sheets through the same daily-sheet engine', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'], { clientFinal: true })
    for (const sheet of world.sheets) {
      const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(sign.status, sign.text).toBe(200)
    }

    const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 2,
      reason: 'اعتماد كشفين من بوابة العميل',
      route: [],
    })
    expect(response.status, response.text).toBe(200)
    expect(response.body.approved_count).toBe(2)
    const { rows } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = ANY($1::text[])',
      [world.sheets.map((sheet) => sheet.id)],
    )
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.state === 'completed')).toBe(true)
  })

  it('refuses direct external reads while the sheet waits at an internal station', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'])
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const external = await seedClientRepActor(app, { clientId: world.org.clientId })

    const read = await external.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(read.status).toBe(403)
    expect(read.body.code).toBe('PermissionDenied')
  })
})
