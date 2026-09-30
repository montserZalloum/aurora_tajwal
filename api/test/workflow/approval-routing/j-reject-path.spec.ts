import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { ownerPool } from '../../setup.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('J · rejection pops path groups and returns the sheet', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('rejects the head group, returns to the origin, then resubmits on the pinned instance', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const { rows: payableBefore } = await ownerPool().query<{ id: string; payable_seconds: string }>(
      'SELECT id, payable_seconds::text FROM attendance_record WHERE department_id = $1 AND entry_date = $2::date ORDER BY employment_contract_id, id',
      [world.org.openDepartmentId, sheet.entryDate],
    )
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_RETURN' })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const reject = await world.approver.agent
      .post(`/api/approvals/daily_sheet/${sheet.id}/reject`)
      .send({ station_id: world.final.id, reason_code_id: reasonCodeId, note: null })
    expect(reject.status, reject.text).toBe(200)
    expect(reject.body.moved_to_station?.id).toBe(world.origin.id)
    const { rows: payableAfter } = await ownerPool().query<{ id: string; payable_seconds: string }>(
      'SELECT id, payable_seconds::text FROM attendance_record WHERE department_id = $1 AND entry_date = $2::date ORDER BY employment_contract_id, id',
      [world.org.openDepartmentId, sheet.entryDate],
    )
    expect(payableAfter, 'rejection is path evidence and leaves every worker-hour byte unchanged').toEqual(payableBefore)
    const { rows: rejectionNotifications } = await ownerPool().query<{ body_ar: string }>(
      `SELECT body_ar FROM notification
        WHERE kind = 'rejection' AND entity_id = $1`,
      [sheet.id],
    )
    expect(rejectionNotifications[0]?.body_ar).toContain('01/09/2026')
    expect(rejectionNotifications[0]?.body_ar).not.toContain('2026-09-01')
    const { rows: returned } = await ownerPool().query<{
      id: string
      cycle: number
      state: string
      current_station_id: string | null
    }>(
      'SELECT id, cycle, state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(returned[0]).toMatchObject({ cycle: 1, state: 'returned', current_station_id: world.origin.id })
    const { rows: popped } = await ownerPool().query<{ station_id: string; popped_by_action_id: string | null }>(
      'SELECT station_id, popped_by_action_id FROM approval_instance_step WHERE instance_id = $1 ORDER BY ordinal',
      [returned[0]!.id],
    )
    expect(popped).toHaveLength(3)
    expect(popped[0]?.popped_by_action_id).not.toBeNull()
    expect(popped[1]?.popped_by_action_id).not.toBeNull()
    expect(popped[2]?.popped_by_action_id, 'the return is a fresh visit to the prior group').toBeNull()
    const { rows: afterRejectSnapshots } = await ownerPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM approval_sheet_snapshot WHERE instance_id = $1',
      [returned[0]!.id],
    )
    expect(afterRejectSnapshots[0]?.n, 'PD-655: rejection preserves the sheet at the return hand-over').toBe(2)

    const resubmit = await world.preparer.agent.post(`/api/approvals/${world.origin.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [world.final.id],
    })
    expect(resubmit.status, resubmit.text).toBe(200)
    const { rows: actions } = await ownerPool().query<{ decision: string; instance_id: string | null }>(
      'SELECT decision, instance_id FROM approval_action WHERE subject_kind = \'daily_sheet\' AND subject_ref = $1 ORDER BY at, id',
      [sheet.id],
    )
    expect(actions.map((action) => action.decision)).toEqual(['submit', 'reject', 'submit'])
    expect(new Set(actions.map((action) => action.instance_id)).size).toBe(1)
    const { rows: afterResubmitSnapshots } = await ownerPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM approval_sheet_snapshot WHERE instance_id = $1',
      [returned[0]!.id],
    )
    expect(afterResubmitSnapshots[0]?.n, 'PD-655: resubmission records a fresh hand-over snapshot').toBe(3)
  })

  it('unwinds a carried S1 → S2 group to the preparer instead of returning to a stale copy', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8220, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'department_head', required: true },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [origin, s1, s2, s3] = chain.stations
    if (!origin || !s1 || !s2 || !s3) throw new Error('carried rejection chain fixture is incomplete')
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const sheet = world.sheets[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_CARRIED_UNWIND' })

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [s1.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const carry = await world.approver.agent.post(`/api/approvals/${s1.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [s2.id, s3.id],
    })
    expect(carry.status, carry.text).toBe(200)
    const firstReject = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: s3.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(firstReject.status, firstReject.text).toBe(200)
    expect(firstReject.body.moved_to_station?.id).toBe(s2.id)

    const secondReject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: s2.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(secondReject.status, secondReject.text).toBe(200)
    expect(secondReject.body.moved_to_station?.id).toBe(origin.id)
    const { rows: activePath } = await ownerPool().query<{ station_id: string; group_id: string }>(
      `SELECT station_id, group_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND popped_at IS NULL ORDER BY ordinal`,
      [sheet.id],
    )
    expect(activePath.map((step) => step.station_id)).toEqual([origin.id])
  })

  it('unwinds three distinct approval levels back to the preparer', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8221, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: true },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [origin, s1, s2, s3] = chain.stations
    if (!origin || !s1 || !s2 || !s3) throw new Error('three-level rejection chain fixture is incomplete')
    const projectManager = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const sheet = world.sheets[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_THREE_LEVEL_UNWIND' })

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [s1.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const forwardOne = await world.approver.agent.post(`/api/approvals/${s1.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [s2.id],
    })
    expect(forwardOne.status, forwardOne.text).toBe(200)
    const forwardTwo = await projectManager.agent.post(`/api/approvals/${s2.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [s3.id],
    })
    expect(forwardTwo.status, forwardTwo.text).toBe(200)

    const unwind = [
      { agent: finalApprover.agent, station: s3, expected: s2 },
      { agent: projectManager.agent, station: s2, expected: s1 },
      { agent: world.approver.agent, station: s1, expected: origin },
    ]
    for (const step of unwind) {
      const rejected = await step.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
        station_id: step.station.id, reason_code_id: reasonCodeId, note: null,
      })
      expect(rejected.status, rejected.text).toBe(200)
      expect(rejected.body.moved_to_station?.id).toBe(step.expected.id)
    }
    const { rows: activePath } = await ownerPool().query<{ station_id: string }>(
      `SELECT station_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND popped_at IS NULL ORDER BY ordinal`,
      [sheet.id],
    )
    expect(activePath.map((step) => step.station_id)).toEqual([origin.id])
  })

  it('J1 · rejection after skipping an optional station returns to the prior actual path step', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8201, [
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
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const [origin, required, optional, final] = chain.stations
    if (!origin || !required || !optional || !final) throw new Error('J1 chain fixture is incomplete')
    const sheet = world.sheets[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_SKIP_REJECT' })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [required.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const sendToFinal = await supervisor.agent.post(`/api/approvals/${required.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(sendToFinal.status, sendToFinal.text).toBe(200)
    const rejected = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: final.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(rejected.status, rejected.text).toBe(200)
    expect(rejected.body.moved_to_station?.id).toBe(required.id)
    const { rows } = await ownerPool().query<{ station_id: string; popped_at: Date | null }>(
      `SELECT station_id, popped_at FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(rows.map((row) => row.station_id)).toEqual([origin.id, required.id, final.id, required.id])
    expect(rows[1]?.popped_at).not.toBeNull()
    expect(rows[2]?.popped_at).not.toBeNull()
    expect(rows[3]?.popped_at).toBeNull()
    expect(rows.some((row) => row.station_id === optional.id)).toBe(false)
  })

  it('repeated rejection pops each group; the origin cannot reject and can resubmit', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const middleId = ulid()
    const middleActor = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    await ownerPool().query('UPDATE approval_station SET sequence = 3 WHERE id = $1', [world.final.id])
    await ownerPool().query(
      `INSERT INTO approval_station
         (id, legal_entity_id, chain_id, sequence, role_id, is_external,
          allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id,
          station_kind, holds_subject, required, gates)
       VALUES ($1, $2, $3, 2, $4, false, false, false, 24, NULL,
               'custom', true, true, ARRAY['payroll', 'invoice'])`,
      [middleId, world.org.legalEntityId, world.chain.chainId, middleActor.roleId],
    )
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_BACK_TWICE' })

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [middleId],
    })
    expect(sign.status, sign.text).toBe(200)
    const toFinal = await middleActor.agent.post(`/api/approvals/${middleId}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [world.final.id],
    })
    expect(toFinal.status, toFinal.text).toBe(200)

    const firstReject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(firstReject.status, firstReject.text).toBe(200)
    expect(firstReject.body.moved_to_station?.id).toBe(middleId)
    const secondReject = await middleActor.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: middleId, reason_code_id: reasonCodeId, note: null,
    })
    expect(secondReject.status, secondReject.text).toBe(200)
    expect(secondReject.body.moved_to_station?.id).toBe(world.origin.id)

    const originReject = await world.preparer.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.origin.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(originReject.status).toBe(409)
    expect(originReject.body.code).toBe('OriginCannotReject')
    const { rows: actionCount } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 AND decision = 'reject'`,
      [sheet.id],
    )
    expect(actionCount[0]?.n).toBe(2)

    const resubmit = await world.preparer.agent.post(`/api/approvals/${world.origin.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [middleId],
    })
    expect(resubmit.status, resubmit.text).toBe(200)
    const { rows: state } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(state[0]).toEqual({ state: 'at_station', current_station_id: middleId })
  })

  it('a returned station can choose a different allowed forward station and retains the popped path', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const returnedActor = await seedStationActor(app, {
      roleCode: 'site_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const returnedActorB = await seedStationActor(app, {
      roleCode: 'site_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const optionalActor = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const supervisorId = ulid()
    const optionalId = ulid()
    await ownerPool().query('UPDATE approval_station SET sequence = 4 WHERE id = $1', [world.final.id])
    await ownerPool().query(
      `INSERT INTO approval_station
         (id, legal_entity_id, chain_id, sequence, role_id, is_external,
          allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id,
          station_kind, holds_subject, required, gates)
       VALUES ($1, $2, $3, 2, $4, false, false, false, 24, NULL,
               'supervisor', true, true, ARRAY['payroll', 'invoice'])`,
      [supervisorId, world.org.legalEntityId, world.chain.chainId, returnedActor.roleId],
    )
    await ownerPool().query(
      `INSERT INTO approval_station
         (id, legal_entity_id, chain_id, sequence, role_id, is_external,
          allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id,
          station_kind, holds_subject, required, gates)
       VALUES ($1, $2, $3, 3, $4, false, false, false, 24, NULL,
               'custom', true, false, ARRAY['payroll', 'invoice'])`,
      [optionalId, world.org.legalEntityId, world.chain.chainId, optionalActor.roleId],
    )

    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_SKIP_AFTER_RETURN' })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [supervisorId],
    })
    expect(sign.status, sign.text).toBe(200)
    const toFinal = await returnedActor.agent.post(`/api/approvals/${supervisorId}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [world.final.id],
    })
    expect(toFinal.status, toFinal.text).toBe(200)
    const rejected = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(rejected.status, rejected.text).toBe(200)
    expect(rejected.body.moved_to_station?.id).toBe(supervisorId)

    const forwarded = await returnedActorB.agent.post(`/api/approvals/${supervisorId}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [optionalId],
    })
    expect(forwarded.status, forwarded.text).toBe(200)
    const { rows: state } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(state[0]).toEqual({ state: 'at_station', current_station_id: optionalId })
    const { rows: path } = await ownerPool().query<{
      station_id: string
      group_id: string
      popped_at: Date | null
      popped_by_action_id: string | null
    }>(
      `SELECT station_id, group_id, popped_at, popped_by_action_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    expect(path.map((step) => step.station_id)).toEqual([
      world.origin.id, supervisorId, world.final.id, supervisorId, optionalId,
    ])
    expect(path[2]?.popped_at).not.toBeNull()
    expect(path[2]?.popped_by_action_id).not.toBeNull()
    expect(path[3]?.popped_at).toBeNull()
    expect(path[4]?.popped_at).toBeNull()

    const returnedSupervisorGroup = path[3]!.group_id
    const forwardedOptionalGroup = path[4]!.group_id
    expect(forwardedOptionalGroup).not.toBe(returnedSupervisorGroup)

    const rejectedAgain = await optionalActor.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: optionalId, reason_code_id: reasonCodeId, note: null,
    })
    expect(rejectedAgain.status, rejectedAgain.text).toBe(200)
    expect(rejectedAgain.body.moved_to_station?.id).toBe(supervisorId)
    const { rows: afterSecondReject } = await ownerPool().query<{
      station_id: string
      group_id: string
      popped_at: Date | null
    }>(
      `SELECT station_id, group_id, popped_at FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
        ORDER BY ordinal`,
      [sheet.id],
    )
    const forwardedStep = afterSecondReject.find((step) => step.group_id === forwardedOptionalGroup)
    const returnedSteps = afterSecondReject.filter((step) => step.group_id === returnedSupervisorGroup)
    const activeSupervisorCopy = afterSecondReject.find((step) => step.station_id === supervisorId && step.popped_at === null)
    expect(forwardedStep?.station_id).toBe(optionalId)
    expect(forwardedStep?.popped_at).not.toBeNull()
    expect(returnedSteps).toHaveLength(1)
    expect(returnedSteps[0]?.popped_at).not.toBeNull()
    expect(activeSupervisorCopy?.group_id).not.toBe(returnedSupervisorGroup)
  })

  it('a rejection lapses a partial dual approval before the origin resubmits', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    await ownerPool().query('UPDATE approval_station SET allows_dual = true WHERE id = $1', [world.final.id])
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_DUAL_REJECT' })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const firstPartial = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(firstPartial.status, firstPartial.text).toBe(200)
    expect(firstPartial.body.dual_progress).toEqual({ required: 2, received: 1 })

    const reject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(reject.status, reject.text).toBe(200)
    expect(reject.body.moved_to_station?.id).toBe(world.origin.id)
    const { rows: popped } = await ownerPool().query<{ group_id: string; popped_by_action_id: string | null }>(
      `SELECT group_id, popped_by_action_id FROM approval_instance_step
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND station_id = $2`,
      [sheet.id, world.final.id],
    )
    expect(popped).toHaveLength(1)
    expect(popped[0]?.popped_by_action_id).not.toBeNull()

    const resend = await world.preparer.agent.post(`/api/approvals/${world.origin.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [world.final.id],
    })
    expect(resend.status, resend.text).toBe(200)
    const secondPartial = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(secondPartial.status, secondPartial.text).toBe(200)
    expect(secondPartial.body.dual_progress).toEqual({ required: 2, received: 1 })
    const { rows: partials } = await ownerPool().query<{ group_id: string }>(
      `SELECT group_id FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 AND decision = 'approve' AND station_id = $2
        ORDER BY at, id`,
      [sheet.id, world.final.id],
    )
    expect(partials).toHaveLength(2)
    expect(partials[0]?.group_id).not.toBe(partials[1]?.group_id)
  })

  it('counts a dual station revisit from its fresh entry time, so the first approver can approve again', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8202, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'custom', roleCode: 'department_head', required: true, allowsDual: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const dual = chain.stations[1]!
    const final = chain.stations[2]!
    const first = await seedStationActor(app, {
      roleCode: 'department_head', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const second = await seedStationActor(app, {
      roleCode: 'department_head', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const sheet = world.sheets[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_DUAL_REVISIT' })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [dual.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const firstVisit = await first.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(firstVisit.status, firstVisit.text).toBe(200)
    const secondVisit = await second.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(secondVisit.status, secondVisit.text).toBe(200)
    const rejected = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: final.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(rejected.status, rejected.text).toBe(200)
    expect(rejected.body.moved_to_station?.id).toBe(dual.id)

    const revisitedOnce = await first.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(revisitedOnce.status, revisitedOnce.text).toBe(200)
    expect(revisitedOnce.body.dual_progress).toEqual({ required: 2, received: 1 })
    const revisitedTwice = await second.agent.post(`/api/approvals/${dual.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(revisitedTwice.status, revisitedTwice.text).toBe(200)
    expect(revisitedTwice.body.subject.current_station_id).toBe(final.id)
    const { rows: visits } = await ownerPool().query<{ entered_at: Date; approvals: number }>(
      `SELECT step.entered_at,
              (SELECT count(*)::int FROM approval_action action
                WHERE action.instance_id = step.instance_id AND action.station_id = step.station_id
                  AND action.decision = 'approve' AND action.at >= step.entered_at) AS approvals
         FROM approval_instance_step step
        WHERE step.instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND step.station_id = $2 AND step.popped_at IS NULL
        ORDER BY step.ordinal DESC LIMIT 1`,
      [sheet.id, dual.id],
    )
    expect(visits[0]?.approvals).toBe(2)
  })

  it('requires a live same-tenant reason code and the note it requires', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const { rows: activeHead } = await ownerPool().query<{ instance_id: string; group_id: string }>(
      `SELECT ai.id AS instance_id, step.group_id
         FROM approval_instance ai
         JOIN approval_instance_step step ON step.instance_id = ai.id
        WHERE ai.daily_sheet_id = $1 AND step.station_id = $2 AND step.popped_at IS NULL
        ORDER BY step.ordinal DESC LIMIT 1`,
      [sheet.id, world.final.id],
    )
    await expect(ownerPool().query(
      `INSERT INTO approval_action
         (id, legal_entity_id, subject_kind, subject_ref, station_id, actor_id, decision, instance_id, group_id)
       VALUES ($1, $2, 'daily_sheet', $3, $4, $5, 'reject', $6, $7)`,
      [ulid(), world.org.legalEntityId, sheet.id, world.final.id, world.approver.userAccountId,
        activeHead[0]!.instance_id, activeHead[0]!.group_id],
    )).rejects.toMatchObject({ code: '23514', constraint: 'approval_action_reject_has_reason' })

    const foreign = await seedSecondLegalEntity()
    const foreignReasonId = `REASON-${ulid()}`
    try {
      await ownerPool().query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note)
         VALUES ($1, $2, 'workflow', $3, 'سبب من كيان آخر', false)`,
        [foreignReasonId, foreign.id, `foreign-${ulid()}`],
      )
      const foreignReject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
        station_id: world.final.id, reason_code_id: foreignReasonId, note: null,
      })
      expect(foreignReject.status).toBe(422)
      expect(foreignReject.body.code).toBe('ValidationFailed')
      expect(foreignReject.body.details.fields[0].path).toBe('reason_code_id')
    } finally {
      await ownerPool().query('DELETE FROM reason_code WHERE id = $1', [foreignReasonId])
      await foreign.cleanup()
    }

    const retiredReasonId = await seedReasonCode({ domain: 'workflow', code: `ROUTING_RETIRED_${ulid()}` })
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredReasonId])
    const retiredReject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: retiredReasonId, note: null,
    })
    expect(retiredReject.status).toBe(422)
    expect(retiredReject.body.code).toBe('ValidationFailed')
    expect(retiredReject.body.details.fields[0].path).toBe('reason_code_id')

    const requiresNoteId = await seedReasonCode({ domain: 'workflow', code: `ROUTING_NOTE_${ulid()}`, requiresNote: true })
    const missingNote = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: requiresNoteId, note: ' ' ,
    })
    expect(missingNote.status).toBe(422)
    expect(missingNote.body.code).toBe('ValidationFailed')
    expect(missingNote.body.details.fields[0].path).toBe('note')

    const validReject = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: requiresNoteId, note: 'الساعات غير صحيحة',
    })
    expect(validReject.status, validReject.text).toBe(200)
    const { rows } = await ownerPool().query<{ reason_code_id: string; note: string | null }>(
      `SELECT reason_code_id, note FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 AND decision = 'reject'`,
      [sheet.id],
    )
    expect(rows).toEqual([{ reason_code_id: requiresNoteId, note: 'الساعات غير صحيحة' }])
  })
})
