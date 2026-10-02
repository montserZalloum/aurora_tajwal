import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ListDailySheetsResponse } from '@tajwal/contracts'
import { ownerPool } from '../../setup.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('R · signed daily-sheet routing', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('pins the client chain, records the path and snapshots each hand-over and completion', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const { rows: initial } = await ownerPool().query<{
      id: string
      state: string
      current_station_id: string | null
      chain_id: string
      cycle: number
    }>(
      'SELECT id, state, current_station_id, chain_id, cycle FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(initial).toHaveLength(1)
    expect(initial[0]).toMatchObject({
      state: 'at_station',
      current_station_id: world.final.id,
      chain_id: world.chain.chainId,
      cycle: 1,
    })
    const { rows: submitActions } = await ownerPool().query<{ decision: string; subject_kind: string }>(
      'SELECT decision, subject_kind FROM approval_action WHERE subject_ref = $1',
      [sheet.id],
    )
    expect(submitActions).toEqual([{ decision: 'submit', subject_kind: 'daily_sheet' }])
    const { rows: beforeCompletion } = await ownerPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM approval_sheet_snapshot WHERE instance_id = $1',
      [initial[0]!.id],
    )
    expect(beforeCompletion[0]?.n).toBe(1)

    const action = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(action.status, action.text).toBe(200)
    const { rows: completed } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(completed[0]).toEqual({ state: 'completed', current_station_id: null })
    const { rows: afterCompletion } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM approval_sheet_snapshot snapshot
        JOIN approval_instance instance ON instance.id = snapshot.instance_id
       WHERE instance.daily_sheet_id = $1`,
      [sheet.id],
    )
    expect(afterCompletion[0]?.n).toBe(2)
  })

  it('prepares an attendance-backed sheet through T-2 and sends that same sheet into its configured chain', async () => {
    const world = await seedRoutingWorld(app)
    const previous = world.sheets[0]!
    await ownerPool().query('DELETE FROM daily_sheet WHERE id = $1', [previous.id])
    const { rows: before } = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
      [world.org.openDepartmentId, previous.entryDate],
    )
    expect(before[0]?.count, 'the attendance record exists without a daily sheet').toBe(0)

    const path = `/api/daily-sheets?department=${world.org.openDepartmentId}&date=${previous.entryDate}` +
      `&site=${world.org.siteId}&page=1&limit=50`
    const firstRead = await world.preparer.agent.get(path)
    expect(firstRead.status, firstRead.text).toBe(200)
    const rows = (firstRead.body as ListDailySheetsResponse).rows
    expect(rows).toHaveLength(1)
    const sheet = rows[0]!
    expect(sheet).toMatchObject({
      department_id: world.org.openDepartmentId,
      site_id: world.org.siteId,
      sheet_date: previous.entryDate,
      status: 'open',
      actual: { seconds: 28_800 },
    })

    const secondRead = await world.preparer.agent.get(path)
    expect((secondRead.body as ListDailySheetsResponse).rows.map((row) => row.id)).toEqual([sheet.id])
    const { rows: stored } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
      [world.org.openDepartmentId, previous.entryDate],
    )
    expect(stored).toEqual([{ id: sheet.id }])

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const { rows: instances } = await ownerPool().query<{
      state: string
      current_station_id: string | null
      chain_id: string
      cycle: number
    }>(
      'SELECT state, current_station_id, chain_id, cycle FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instances).toEqual([{
      state: 'at_station',
      current_station_id: world.final.id,
      chain_id: world.chain.chainId,
      cycle: 1,
    }])
  })

  it('Re-pinned by PD-652: a rotating final station completes on its first approval', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    await ownerPool().query('UPDATE approval_station SET rotating = true WHERE id = $1', [world.final.id])
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const approval = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(approval.status, approval.text).toBe(200)
    const { rows: instance } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id],
    )
    const { rows: approvals } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_action
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND station_id = $2 AND decision = 'approve'`,
      [sheet.id, world.final.id],
    )
    expect(instance[0]?.state).toBe('completed')
    expect(approvals[0]?.count).toBe(1)
  })

  it('replays an approval once and does not retain an idempotency key for a rejected route', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const key = 'approval-routing-failed-then-replayed'
    const refused = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`)
      .set('Idempotency-Key', key)
      .send({
        subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [world.origin.id],
      })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('InvalidNextStation')

    const approvedBody = {
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    }
    const approved = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`)
      .set('Idempotency-Key', key)
      .send(approvedBody)
    expect(approved.status, approved.text).toBe(200)
    const replay = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`)
      .set('Idempotency-Key', key)
      .send(approvedBody)
    expect(replay.status, replay.text).toBe(200)
    expect(replay.body).toEqual(approved.body)

    const { rows: sideEffects } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_action
        WHERE subject_ref = $1 AND station_id = $2 AND decision = 'approve'`,
      [sheet.id, world.final.id],
    )
    expect(sideEffects[0]?.count).toBe(1)
  })

  it('R2 · lets the required supervisor skip one optional station to the final station', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8101, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: false },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const supervisor = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const [origin, required, optional, final] = chain.stations
    if (!origin || !required || !optional || !final) throw new Error('R2 chain fixture is incomplete')
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [required.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const approve = await supervisor.agent.post(`/api/approvals/${required.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(approve.status, approve.text).toBe(200)
    expect(approve.body.moved_to_station.id).toBe(final.id)

    const { rows } = await ownerPool().query<{ station_id: string; popped_at: Date | null }>(
      `SELECT station_id, popped_at FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(rows.map((row) => row.station_id)).toEqual([origin.id, required.id, final.id])
    expect(rows.every((row) => row.popped_at === null)).toBe(true)
  })

  it('R3 · lets the preparer skip multiple optional stations to the required final station', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8102, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: false },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: false },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [origin, , , final] = chain.stations
    if (!origin || !final) throw new Error('R3 chain fixture is incomplete')
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const { rows } = await ownerPool().query<{ station_id: string }>(
      `SELECT station_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(rows.map((row) => row.station_id)).toEqual([origin.id, final.id])
  })

  it('R4 · refuses to skip a required station before an optional and final station', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8103, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: false },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const final = chain.stations.at(-1)!
    const sheet = world.sheets[0]!
    const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [final.id],
    })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('InvalidNextStation')
    const { rows } = await ownerPool().query('SELECT id FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id])
    expect(rows).toEqual([])
  })

  it('refuses sign with ApprovalChainMissing and rolls back the signature and instance', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [world.chain.chainId])
    await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [world.chain.chainId])

    const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('ApprovalChainMissing')
    const { rows: sheetRows } = await ownerPool().query<{ status: string; supervisor_signed_at: Date | null }>(
      'SELECT status, supervisor_signed_at FROM daily_sheet WHERE id = $1',
      [sheet.id],
    )
    expect(sheetRows[0]).toEqual({ status: 'open', supervisor_signed_at: null })
    const { rows: instances } = await ownerPool().query('SELECT id FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id])
    expect(instances).toEqual([])
  })

  it('refuses a non-forward destination without writing signature, instance, or action', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.origin.id],
    })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('InvalidNextStation')
    const { rows: sheetRows } = await ownerPool().query<{ status: string; supervisor_signed_at: Date | null }>(
      'SELECT status, supervisor_signed_at FROM daily_sheet WHERE id = $1',
      [sheet.id],
    )
    expect(sheetRows[0]).toEqual({ status: 'open', supervisor_signed_at: null })
    const { rows: instanceRows } = await ownerPool().query('SELECT id FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id])
    expect(instanceRows).toEqual([])
    const { rows: actions } = await ownerPool().query('SELECT id FROM approval_action WHERE subject_ref = $1', [sheet.id])
    expect(actions).toEqual([])
  })

  it('R5 · refuses a destination from another chain and any route from the final station', async () => {
    const world = await seedRoutingWorld(app)
    const foreign = await seedRoutingWorld(app, ['2026-09-01'], { n: 2 })
    const sheet = world.sheets[0]!
    const foreignDestination = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [foreign.final.id],
    })
    expect(foreignDestination.status).toBe(422)
    expect(foreignDestination.body.code).toBe('InvalidNextStation')

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const afterFinal = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [world.origin.id],
    })
    expect(afterFinal.status).toBe(422)
    expect(afterFinal.body.code).toBe('InvalidNextStation')
    expect(afterFinal.body.details.allowed_next).toEqual([])
  })

  it('counts a carried dual approval as one of two, keeps the group at the station, and keys identity by effective approver', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    await ownerPool().query(
      'UPDATE approval_station SET role_id = $2, allows_dual = true WHERE id = $1',
      [world.final.id, world.preparer.roleId],
    )

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const { rows: carried } = await ownerPool().query<{ group_id: string; carried: boolean }>(
      `SELECT group_id, carried FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1
          AND station_id = $2 AND decision = 'approve'`,
      [sheet.id, world.final.id],
    )
    expect(carried).toHaveLength(1)
    expect(carried[0]?.carried, 'PD-655: carry-through is the first approval in the dual group').toBe(true)

    const sameApprover = await world.preparer.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(sameApprover.status, sameApprover.text).toBe(409)
    expect(sameApprover.body.code).toBe('SameApproverTwice')

    const secondApprover = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const second = await secondApprover.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(second.status, second.text).toBe(200)
    expect(second.body.dual_progress).toEqual({ required: 2, received: 2 })
    const { rows: completed } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(completed[0]).toEqual({ state: 'completed', current_station_id: null })
  })
})
