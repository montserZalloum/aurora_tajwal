import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { ownerPool } from '../../setup.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedDelegationFixture, seedStationActor } from '../../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

async function addMiddleStation(
  chainId: string,
  entityId: string,
  roleId: string,
  finalStationId: string,
): Promise<string> {
  const id = ulid()
  await ownerPool().query(
    `UPDATE approval_station
        SET sequence = 3, required = true
      WHERE id = $1`,
    [finalStationId],
  )
  await ownerPool().query(
    `INSERT INTO approval_station
       (id, legal_entity_id, chain_id, sequence, role_id, is_external,
        allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id,
        station_kind, holds_subject, required, gates)
     VALUES ($1, $2, $3, 2, $4, false, false, false, 24, NULL,
             'custom', true, true, ARRAY['payroll', 'invoice'])`,
    [id, entityId, chainId, roleId],
  )
  return id
}

describe('S · same-user carry-through and delegated eligibility', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('carries an approval through an eligible final station and completes', async () => {
    const world = await seedRoutingWorld(app)
    await ownerPool().query(
      'UPDATE approval_station SET role_id = $2 WHERE id = $1',
      [world.final.id, world.origin.roleId],
    )
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const { rows: actions } = await ownerPool().query<{
      decision: string
      station_id: string
      group_id: string
      carried: boolean
    }>(
      `SELECT decision, station_id, group_id, carried FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 ORDER BY at, id`,
      [sheet.id],
    )
    expect(actions).toHaveLength(2)
    expect(actions[1]).toMatchObject({ decision: 'approve', station_id: world.final.id, carried: true })
    expect(actions[1]?.group_id).toBe(actions[0]?.group_id)
    const { rows: instance } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instance[0]?.state).toBe('completed')
  })

  it('S3 · lets the sender skip an optional station they could approve', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8301, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'site_supervisor', required: false },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [origin, optional, final] = chain.stations
    if (!origin || !optional || !final) throw new Error('S3 chain fixture is incomplete')
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const { rows: path } = await ownerPool().query<{ station_id: string }>(
      `SELECT station_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(path.map((row) => row.station_id)).toEqual([origin.id, final.id])
    const { rows: optionalActions } = await ownerPool().query(
      'SELECT id FROM approval_action WHERE subject_kind = \'daily_sheet\' AND subject_ref = $1 AND station_id = $2',
      [sheet.id, optional.id],
    )
    expect(optionalActions).toEqual([])
  })

  it('S8 · refuses a route that claims carry-through at a station the sender cannot approve', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8302, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: false },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const middle = chain.stations[1]!
    const final = chain.stations[2]!
    const sheet = world.sheets[0]!
    const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [middle.id, final.id],
    })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('InvalidRoute')
    const { rows: instances } = await ownerPool().query('SELECT id FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id])
    const { rows: actions } = await ownerPool().query('SELECT id FROM approval_action WHERE subject_ref = $1', [sheet.id])
    expect(instances).toEqual([])
    expect(actions).toEqual([])
  })

  it('carries one approval across two consecutive required stations in a shared group', async () => {
    const world = await seedRoutingWorld(app)
    const middleId = await addMiddleStation(
      world.chain.chainId,
      world.org.legalEntityId,
      world.origin.roleId,
      world.final.id,
    )
    await ownerPool().query(
      'UPDATE approval_station SET role_id = $2 WHERE id = $1',
      [world.final.id, world.origin.roleId],
    )
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [middleId, world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const { rows: carried } = await ownerPool().query<{
      station_id: string
      group_id: string
      actor_id: string
      carried: boolean
    }>(
      `SELECT station_id, group_id, actor_id, carried FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 AND decision = 'approve'
        ORDER BY at, id`,
      [sheet.id],
    )
    expect(carried.map((action) => action.station_id)).toEqual([middleId, world.final.id])
    expect(new Set(carried.map((action) => action.group_id)).size).toBe(1)
    expect(carried.every((action) => action.actor_id === world.preparer.userAccountId && action.carried)).toBe(true)
    const { rows: path } = await ownerPool().query<{ station_id: string; group_id: string }>(
      `SELECT station_id, group_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(path.map((step) => step.station_id)).toEqual([world.origin.id, middleId, world.final.id])
    expect(new Set(path.map((step) => step.group_id)).size).toBe(1)
  })

  it('records the delegator and delegation on a carried approval', async () => {
    const world = await seedRoutingWorld(app)
    const middleId = await addMiddleStation(
      world.chain.chainId,
      world.org.legalEntityId,
      world.final.roleId,
      world.final.id,
    )
    const delegator = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const delegation = await seedDelegationFixture({
      from: delegator.userAccountId,
      to: world.preparer.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: middleId,
      fromDate: '2020-01-01',
      toDate: '2999-12-31',
    })
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [middleId, world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const { rows } = await ownerPool().query<{
      actor_id: string
      acting_for_user_id: string | null
      delegation_id: string | null
      carried: boolean
    }>(
      `SELECT actor_id, acting_for_user_id, delegation_id, carried FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1
          AND station_id = $2 AND decision = 'approve'`,
      [sheet.id, middleId],
    )
    expect(rows).toEqual([{
      actor_id: world.preparer.userAccountId,
      acting_for_user_id: delegator.userAccountId,
      delegation_id: delegation.id,
      carried: true,
    }])
    const history = await world.preparer.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=100`)
    expect(history.status, history.text).toBe(200)
    expect(history.body.rows.find((row: { station_id: string; carried: boolean }) =>
      row.station_id === middleId && row.carried,
    )).toMatchObject({
      acting_for_user_id: delegator.userAccountId,
      actor_display_name: expect.any(String),
      acting_for_display_name: expect.any(String),
    })
  })

  it('clears the source delegation when the sender carries at a destination they hold in their own right', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8302, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: true, allowsDual: true },
    ])
    const source = chain.stations[1]!
    const destination = chain.stations[2]!
    const delegator = await seedStationActor(app, {
      roleCode: 'department_head', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const sender = await seedStationActor(app, {
      roleCode: 'project_manager', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const delegation = await seedDelegationFixture({
      from: delegator.userAccountId,
      to: sender.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: source.id,
      fromDate: '2020-01-01',
      toDate: '2999-12-31',
    })
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [source.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const sent = await sender.agent.post(`/api/approvals/${source.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [destination.id],
    })
    expect(sent.status, sent.text).toBe(200)
    const { rows } = await ownerPool().query<{
      actor_id: string; acting_for_user_id: string | null; delegation_id: string | null; carried: boolean
    }>(
      `SELECT actor_id, acting_for_user_id, delegation_id, carried FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 AND station_id = $2 AND decision = 'approve'`,
      [sheet.id, destination.id],
    )
    expect(rows).toEqual([{
      actor_id: sender.userAccountId, acting_for_user_id: null, delegation_id: null, carried: true,
    }])
    const duplicate = await sender.agent.post(`/api/approvals/${destination.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.code).toBe('SameApproverTwice')
    expect(delegation.id).toBeTruthy()
  })

  it('requires two fresh approvals when a rejection returns to a dual station', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8304, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true, allowsDual: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const dual = chain.stations[1]!
    const final = chain.stations[2]!
    const secondDualApprover = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_DUAL_REVISIT' })
    const sheet = world.sheets[0]!

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [dual.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const firstVisitA = await world.approver.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(firstVisitA.body.dual_progress).toEqual({ required: 2, received: 1 })
    const firstVisitB = await secondDualApprover.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(firstVisitB.status, firstVisitB.text).toBe(200)
    expect(firstVisitB.body.dual_progress).toEqual({ required: 2, received: 2 })

    const rejection = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: final.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(rejection.status, rejection.text).toBe(200)
    expect(rejection.body.moved_to_station?.id).toBe(dual.id)

    const revisitA = await world.approver.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(revisitA.status, revisitA.text).toBe(200)
    expect(revisitA.body.dual_progress).toEqual({ required: 2, received: 1 })
    const revisitB = await secondDualApprover.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(revisitB.status, revisitB.text).toBe(200)
    expect(revisitB.body.dual_progress).toEqual({ required: 2, received: 2 })
    const { rows } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(rows[0]).toEqual({ state: 'at_station', current_station_id: final.id })
  })

  // Re-pinned by PD-653: each return pops the prior visit and appends one fresh active copy.
  it('S7 · rejecting from a carried group unwinds to the preceding active group', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8303, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: true },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [, supervisorStation, carriedStation, finalStation] = chain.stations
    if (!supervisorStation || !carriedStation || !finalStation) throw new Error('S7 chain fixture is incomplete')
    const supervisor = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const delegator = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const delegation = await seedDelegationFixture({
      from: delegator.userAccountId,
      to: supervisor.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: carriedStation.id,
      fromDate: '2020-01-01',
      toDate: '2999-12-31',
    })
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const sheet = world.sheets[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_CARRIED_GROUP_REJECT' })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [supervisorStation.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const carry = await supervisor.agent.post(`/api/approvals/${supervisorStation.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve',
      route: [carriedStation.id, finalStation.id],
    })
    expect(carry.status, carry.text).toBe(200)
    const finalReject = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: finalStation.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(finalReject.status, finalReject.text).toBe(200)
    expect(finalReject.body.moved_to_station?.id).toBe(carriedStation.id)
    const { rows: rejectionNotices } = await ownerPool().query<{ recipient_user_id: string; body_ar: string }>(
      `SELECT recipient_user_id, body_ar FROM notification
        WHERE kind = 'rejection' AND entity_id = $1`,
      [sheet.id],
    )
    const { rows: reasonRows } = await ownerPool().query<{ name_ar: string }>(
      'SELECT name_ar FROM reason_code WHERE id = $1',
      [reasonCodeId],
    )
    expect(rejectionNotices.map((notice) => notice.recipient_user_id)).toEqual(
      expect.arrayContaining([supervisor.userAccountId, delegator.userAccountId]),
    )
    expect(rejectionNotices.every((notice) => notice.body_ar.includes(reasonRows[0]!.name_ar))).toBe(true)

    const carriedReject = await supervisor.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: carriedStation.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(carriedReject.status, carriedReject.text).toBe(200)
    expect(carriedReject.body.moved_to_station?.id).toBe(chain.stations[0]!.id)
    const { rows: path } = await ownerPool().query<{ station_id: string; group_id: string; popped_by_action_id: string | null }>(
      `SELECT station_id, group_id, popped_by_action_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(path.map((step) => step.station_id)).toEqual([
      chain.stations[0]!.id, supervisorStation.id, carriedStation.id, finalStation.id,
      supervisorStation.id, carriedStation.id, chain.stations[0]!.id,
    ])
    expect(path[1]?.group_id).toBe(path[2]?.group_id)
    expect(path[1]?.popped_by_action_id).toBe(path[2]?.popped_by_action_id)
    expect(path[1]?.popped_by_action_id).not.toBeNull()
    expect(path[2]?.popped_by_action_id).not.toBeNull()
    expect(path[4]?.group_id).toBe(path[5]?.group_id)
    expect(path[4]?.popped_by_action_id).not.toBeNull()
    expect(path[5]?.popped_by_action_id).toBe(path[4]?.popped_by_action_id)
    expect(path[0]?.popped_by_action_id).not.toBeNull()
    expect(path[6]?.popped_by_action_id).toBeNull()
    expect(path[6]?.group_id).not.toBe(path[0]?.group_id)
    expect(delegation.id).toBeTruthy()
  })

  // Re-pinned by PD-653: the old carried visit remains popped in history; the return is a new group.
  it('history shows each carried station in one group and a later reject appends a fresh return group', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const middleId = ulid()
    await ownerPool().query('UPDATE approval_station SET sequence = 3 WHERE id = $1', [world.final.id])
    await ownerPool().query(
      `INSERT INTO approval_station
         (id, legal_entity_id, chain_id, sequence, role_id, is_external,
          allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id,
          station_kind, holds_subject, required, gates)
       VALUES ($1, $2, $3, 2, $4, false, false, false, 24, NULL,
               'supervisor', true, false, ARRAY['payroll', 'invoice'])`,
      [middleId, world.org.legalEntityId, world.chain.chainId, world.origin.roleId],
    )

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [middleId, world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const history = await world.preparer.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=100`)
    expect(history.status, history.text).toBe(200)
    const carried = history.body.rows.find((row: { station_id: string | null; carried: boolean }) =>
      row.station_id === middleId && row.carried,
    )
    expect(carried, 'one carried action is visible for the configured middle station').toBeTruthy()
    expect(carried.group_id).toBeTruthy()
    const { rows: groupPath } = await ownerPool().query<{ station_id: string; group_id: string }>(
      `SELECT station_id, group_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND station_id = ANY($2::text[]) ORDER BY ordinal`,
      [sheet.id, [world.origin.id, middleId]],
    )
    expect(groupPath.map((row) => row.station_id)).toEqual([world.origin.id, middleId])
    expect(new Set(groupPath.map((row) => row.group_id).concat(carried.group_id)).size).toBe(1)

    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_CARRY_REJECT' })
    const reject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(reject.status, reject.text).toBe(200)
    expect(reject.body.moved_to_station?.id).toBe(middleId)
    const { rows: instance } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instance[0]).toEqual({ state: 'returned', current_station_id: middleId })
    const { rows: active } = await ownerPool().query<{ station_id: string; group_id: string }>(
      `SELECT station_id, group_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND popped_at IS NULL ORDER BY ordinal`,
      [sheet.id],
    )
    expect(active.map((row) => row.station_id)).toEqual([world.origin.id, middleId])
    expect(new Set(active.map((row) => row.group_id)).size).toBe(1)
    expect(active[0]?.group_id).not.toBe(carried.group_id)
  })
})
