import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { clientSheetResponseSchema } from '@tajwal/contracts'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedDelegationFixture, seedStationActor } from '../../fixtures/p6/index.js'
import { seedClientRepActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('C · external client portal acts on daily-sheet approvals', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('lists and approves the client station through the same daily-sheet instance', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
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
    expect(act.body.subject).toMatchObject({
      kind: 'daily_sheet', ref: sheet.id, status: 'completed', current_station_id: null,
    })
    expect(act.body.moved_to_station).toBeNull()
    const { rows: completed } = await ownerPool().query<{ state: string }>(
      `SELECT state FROM approval_instance WHERE daily_sheet_id = $1 AND state <> 'superseded'
        ORDER BY cycle DESC LIMIT 1`,
      [sheet.id],
    )
    expect(completed[0]?.state).toBe('completed')

    // A successful final approval must survive fresh daily, monthly and detail reads.
    for (const path of [
      `/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`,
      `/api/portal/client/sheets/monthly?department_id=${world.org.openDepartmentId}&period=2026-09`,
    ]) {
      const fresh = await world.approver.agent.get(path)
      expect(fresh.status, fresh.text).toBe(200)
      const body = clientSheetResponseSchema.parse(fresh.body)
      expect(body.pending_count).toBe(0)
      expect(body.batch_options).toEqual([])
      expect(body.sheets).toContainEqual(expect.objectContaining({
        daily_sheet_id: sheet.id,
        instance_id: portal.body.sheets[0].instance_id,
        state: 'completed',
        current_station_id: null,
        client_station_id: null,
        at_client_station: false,
      }))
    }
    const detail = await world.preparer.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(detail.status, detail.text).toBe(200)
    expect(detail.body).toMatchObject({ state: 'completed', current_station_id: null })
    const history = await world.approver.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=100`)
    expect(history.status, history.text).toBe(200)
    expect(history.body.rows).toContainEqual(expect.objectContaining({
      subject_ref: sheet.id, station_id: world.final.id, actor_id: world.approver.userAccountId, decision: 'approve',
    }))
  })

  it('serves the changed-sheet diff and client notification link at the receiving station', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const editor = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })

    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P5B_CLIENT_DIFF' })
    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
    )
    // PD-673 R8: the 28 800 → 25 200 edit is an `approved_reduction` posted to R8's own
    // endpoint, not the superseded `PUT /attendance/{id}` `to_seconds` arm WS-F removes.
    const adjusted = await editor.agent.post(`/api/attendance/${world.records[0]!.id}/adjustments`).send({
      kind: 'approved_reduction', to_seconds: { seconds: 25_200 }, reason_code_id: reasonCodeId,
      note: null, override_id: null, expected_version: versionRows[0]!.version,
    })
    expect(adjusted.status, adjusted.text).toBe(200)

    const response = await world.approver.agent.get(
      `/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`,
    )
    expect(response.status, response.text).toBe(200)
    const body = clientSheetResponseSchema.parse(response.body)
    const portalSheet = body.sheets.find((candidate) => candidate.daily_sheet_id === sheet.id)
    expect(portalSheet?.change_events).toContainEqual(expect.objectContaining({
      event_type: 'changed_after_submit',
      actor_id: editor.userAccountId,
      actor_display_name: expect.any(String),
      rows: [expect.objectContaining({
        attendance_record_id: world.records[0]!.id,
        before: expect.objectContaining({ payable_seconds: 28_800 }),
        after: expect.objectContaining({ payable_seconds: 25_200 }),
      })],
    }))
    const { rows: notifications } = await ownerPool().query<{ recipient_user_id: string; link: string }>(
      `SELECT recipient_user_id, link FROM notification
        WHERE entity_id = $1 AND kind = 'approval_changed'`, [sheet.id],
    )
    expect(notifications).toContainEqual(expect.objectContaining({
      recipient_user_id: world.approver.userAccountId,
      link: `/portal/client-daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`,
    }))
  })

  it('batch acts on several client sheets through the same daily-sheet engine', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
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

  it('returns and uses each monthly sheet’s own client station across a chain fork', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
    await ownerPool().query('UPDATE approval_chain SET valid_to = $2::date WHERE id = $1', [world.chain.chainId, '2026-09-02'])
    const successor = await seedChainFixture({
      n: 9904,
      scopeKind: 'client',
      scopeRef: world.org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2026-09-02',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep', required: true },
      ],
    })
    const oldSheet = world.sheets[0]!
    const successorSheet = world.sheets[1]!
    const signedOld = await world.preparer.agent.post(`/api/daily-sheets/${oldSheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signedOld.status, signedOld.text).toBe(200)
    const signedSuccessor = await world.preparer.agent.post(`/api/daily-sheets/${successorSheet.id}/sign`).send({
      signed_by: null, note: null, route: [successor.stations[1]!.id],
    })
    expect(signedSuccessor.status, signedSuccessor.text).toBe(200)

    const portal = await world.approver.agent.get(
      `/api/portal/client/sheets/monthly?department_id=${world.org.openDepartmentId}&period=2026-09`,
    )
    expect(portal.status, portal.text).toBe(200)
    expect(portal.body.sheets).toEqual(expect.arrayContaining([
      expect.objectContaining({ daily_sheet_id: oldSheet.id, current_station_id: world.final.id }),
      expect.objectContaining({ daily_sheet_id: successorSheet.id, current_station_id: successor.stations[1]!.id }),
    ]))

    for (const stationId of [world.final.id, successor.stations[1]!.id]) {
      const batch = await world.approver.agent.post(`/api/approvals/${stationId}/batch`).send({
        scope: {
          department_id: world.org.openDepartmentId,
          date_from: '2026-09-01',
          date_to: '2026-09-30',
        },
        filter: { exclude_flagged: true },
        expected_count: 1,
        reason: 'اعتماد كشف حسب محطة نسخته',
        route: [],
      })
      expect(batch.status, batch.text).toBe(200)
      expect(batch.body.approved_count).toBe(1)
    }
    const { rows: completed } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = ANY($1::text[]) ORDER BY daily_sheet_id',
      [[oldSheet.id, successorSheet.id]],
    )
    expect(completed).toHaveLength(2)
    expect(completed.every((row) => row.state === 'completed')).toBe(true)
  })

  it('refuses direct external reads while the sheet waits at an internal station', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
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

  it('hides another client’s sheet as 404 on history, approval read, act and reject', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
    const sheet = world.sheets[0]!
    const otherClient = await seedOrgFixture({ n: 2 })
    const otherRep = await seedClientRepActor(app, { n: 2, clientId: otherClient.clientId })
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_OTHER_CLIENT_404' })
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
    const { rows: before } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_action WHERE subject_kind = 'daily_sheet' AND subject_ref = $1`,
      [sheet.id],
    )

    const history = await otherRep.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=20`)
    const approval = await otherRep.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    const act = await otherRep.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    const reject = await otherRep.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: reasonCodeId, note: null,
    })

    expect(history.status, history.text).toBe(404)
    expect(approval.status, approval.text).toBe(404)
    expect(act.status, act.text).toBe(404)
    expect(reject.status, reject.text).toBe(404)
    const { rows: after } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_action WHERE subject_kind = 'daily_sheet' AND subject_ref = $1`,
      [sheet.id],
    )
    expect(after).toEqual(before)
  })

  it('the delegation realm trigger refuses either cross-realm path into a client_rep station', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true, attendedSegmentSeconds: 28_800 })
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
