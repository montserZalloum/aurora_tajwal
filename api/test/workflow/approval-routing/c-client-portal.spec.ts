import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedDelegationFixture, seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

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
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    const route = await configureRoutingChain(world, 9903, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head' },
      { sequence: 3, stationKind: 'client_rep', roleCode: 'external_client_rep' },
    ])
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [route.stations[1]!.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const read = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(read.status).toBe(403)
    expect(read.body.code).toBe('PermissionDenied')
  })

  it('the delegation realm trigger refuses either cross-realm path into a client_rep station', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    const staff = await seedStationActor(app, {
      roleCode: 'site_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const external = world.approver
    const delegationOptions = {
      scopeRef: world.org.openDepartmentId,
      stationId: world.final.id,
      fromDate: '2026-01-01',
      toDate: '2026-12-31',
    }

    await expect(seedDelegationFixture({
      ...delegationOptions,
      from: staff.userAccountId,
      to: external.userAccountId,
      n: 9901,
    })).rejects.toMatchObject({ code: '23514' })
    await expect(seedDelegationFixture({
      ...delegationOptions,
      from: external.userAccountId,
      to: staff.userAccountId,
      n: 9902,
    })).rejects.toMatchObject({ code: '23514' })
  })
})
