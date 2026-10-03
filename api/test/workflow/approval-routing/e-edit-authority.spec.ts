import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Agent } from 'supertest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedStationActor, seedClientRepActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { seedDelegationFixture } from '../../fixtures/p6/delegations.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { mayEditViaWorkflow } from '../../../src/operations/attendance/index.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

async function adjustmentReason() {
  return seedReasonCode({ domain: 'attendance_correction', code: 'P4_EDIT_AUTHORITY' })
}

async function adjust(
  agent: Agent,
  recordId: string,
  reasonCodeId: string,
  seconds = 25_200,
) {
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1',
    [recordId],
  )
  // R8's SEPARATE ENDPOINT, not the retired `PUT /attendance/{id}`.
  //
  // This file is about WHO may edit an attendance record while it is in a workflow — E1's
  // returned-holder rights, the external refusal, the delegate. The business intent is the
  // authority question, and R8 moved the route without moving the authority: the endpoint
  // below carries the SAME `attendance.adjustment.create` permission the `PUT` arm did
  // (`manual-entry.controller.ts:129`), precisely so an operator who could raise hours under
  // the old contract can under the new one. So this is a route change, not a change of what
  // is being tested.
  //
  // `kind: 'discretion'` is R8's name for what the old `correction` meant here: hours raised
  // WITH authority, which is the whole subject of this file. It carries a mandatory note
  // (BR-16) alongside the reason code — the code is a dropdown, the note is the human
  // sentence, and the schema refuses one without the other. The note is Arabic, like every
  // other operator-facing string.
  return agent.post(`/api/attendance/${recordId}/adjustments`).send({
    kind: 'discretion',
    to_seconds: { seconds },
    reason_code_id: reasonCodeId,
    note: 'تصحيح ساعات الغياب بإشراف المشرف',
    override_id: null,
    expected_version: rows[0]!.version,
  })
}

/**
 * The `workflow_edit` audit block of the LAST adjustment posted against a record.
 *
 * R8 moved the audit's home with the endpoint: the retired `PUT /attendance/{id}` wrote its
 * after-image on `attendance_record`, while an R8 adjustment is its own domain object and
 * `conflict-resolution.service.ts:1337-1353` writes the block on `attendance_adjustment`,
 * keyed by the adjustment's own id. So the query follows the ADJUSTMENT rather than the
 * record — same assertion («which station authorised this, and on whose behalf»), read from
 * the row the product writes it to.
 */
async function lastEditAudit(recordId: string): Promise<{ after: Record<string, any> }[]> {
  const { rows } = await ownerPool().query<{ after: Record<string, any> }>(
    `SELECT ae.after
       FROM attendance_adjustment adj
       JOIN audit_event ae
         ON ae.entity_type = 'attendance_adjustment' AND ae.entity_id = adj.id
      WHERE adj.attendance_record_id = $1
      ORDER BY ae.at DESC, ae.id DESC
      LIMIT 1`,
    [recordId],
  )
  return rows
}

async function internalMiddle(
  app: TestApp,
  world: Awaited<ReturnType<typeof seedRoutingWorld>>,
  n: number,
) {
  const chain = await configureRoutingChain(world, n, [
    { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
    { sequence: 2, stationKind: 'supervisor', roleCode: 'hr' },
    { sequence: 3, stationKind: 'custom', roleCode: 'department_head' },
  ])
  const middle = chain.stations[1]!
  const actor = await seedStationActor(app, {
    roleCode: 'hr',
    scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    permissions: ['workflow.approval.act', 'workflow.approval.read', 'workflow.approval.reject'],
  })
  return { chain, middle, actor }
}

async function returnSheetToMiddle(
  world: Awaited<ReturnType<typeof seedRoutingWorld>>,
  middle: { id: string },
  middleActor: { agent: Agent },
) {
  const sheet = world.sheets[0]!
  const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
    signed_by: null, note: null, route: [middle.id],
  })
  expect(signed.status, signed.text).toBe(200)
  const chain = await ownerPool().query<{ id: string }>(
    'SELECT id FROM approval_station WHERE id = $1', [middle.id],
  )
  expect(chain.rows).toHaveLength(1)
  const finalId = (await ownerPool().query<{ id: string }>(
    `SELECT station.id FROM approval_station station
      JOIN approval_chain chain ON chain.id = station.chain_id
     WHERE chain.id = (SELECT chain_id FROM approval_instance WHERE daily_sheet_id = $1)
       AND station.sequence = 3`,
    [sheet.id],
  )).rows[0]!.id
  const advanced = await middleActor.agent.post(`/api/approvals/${middle.id}/act`).send({
    subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [finalId],
  })
  expect(advanced.status, advanced.text).toBe(200)
  const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P4_EDIT_RETURN' })
  const returned = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
    station_id: finalId,
    reason_code_id: reasonCodeId,
    note: null,
  })
  expect(returned.status, returned.text).toBe(200)
  expect(returned.body.moved_to_station.id).toBe(middle.id)
  return { sheet, finalId }
}

describe('E · additive returned-holder edit authority (PD-654)', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('E1 · grants an internal returned holder edit rights only until send', async () => {
    const world = await seedRoutingWorld(app)
    const { middle, actor } = await internalMiddle(app, world, 8301)
    const { sheet, finalId } = await returnSheetToMiddle(world, middle, actor)
    const reasonCodeId = await adjustmentReason()

    const edited = await adjust(actor.agent, world.records[0]!.id, reasonCodeId)
    expect(edited.status, edited.text).toBe(200)
    const audit = await lastEditAudit(world.records[0]!.id)
    expect(audit[0]?.after.workflow_edit).toMatchObject({ instance_id: expect.any(String), cycle: 1 })

    const sent = await actor.agent.post(`/api/approvals/${middle.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [finalId],
    })
    expect(sent.status, sent.text).toBe(200)
    const refused = await adjust(actor.agent, world.records[0]!.id, reasonCodeId, 24_000)
    expect(refused.status).toBe(403)
    const { rows: events } = await ownerPool().query<{ event_type: string; details: Record<string, any> }>(
      `SELECT event_type, details FROM approval_instance_event
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)`,
      [sheet.id],
    )
    expect(events).toHaveLength(2)
    expect(events).toContainEqual(expect.objectContaining({
      event_type: 'returned_holder_edit',
      details: expect.objectContaining({ holder_station_id: middle.id }),
    }))
    const handoff = events.find((event) => event.details.send_snapshot_action_id)
    expect(handoff).toMatchObject({
      event_type: 'returned_holder_edit',
      details: expect.objectContaining({
        reason_ar: 'عُدِّل بعد الإرجاع',
        return_snapshot_action_id: expect.any(String),
        send_snapshot_action_id: expect.any(String),
        rows: [expect.objectContaining({ attendance_record_id: world.records[0]!.id })],
      }),
    })
    expect(events.every((event) => (event.details.rows?.length ?? 0) > 0)).toBe(true)
  })

  it('E2 · an external station can reject and send but cannot edit after the sheet returns to it', async () => {
    const world = await seedRoutingWorld(app)
    await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [world.chain.chainId])
    await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [world.chain.chainId])
    const chain = await seedChainFixture({
      n: 8302,
      scopeKind: 'client',
      scopeRef: world.org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
        { sequence: 3, stationKind: 'custom', roleCode: 'hr' },
      ],
    })
    const external = await seedClientRepActor(app, { clientId: world.org.clientId })
    const final = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [chain.stations[1]!.id],
    })
    expect(signed.status, signed.text).toBe(200)
    const externalSent = await external.agent.post(`/api/approvals/${chain.stations[1]!.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [chain.stations[2]!.id],
    })
    expect(externalSent.status, externalSent.text).toBe(200)
    const rejectReasonId = await seedReasonCode({ domain: 'workflow', code: 'P4_EXTERNAL_RETURN' })
    const returned = await final.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: chain.stations[2]!.id,
      reason_code_id: rejectReasonId,
      note: null,
    })
    expect(returned.status, returned.text).toBe(200)
    expect(returned.body.moved_to_station.id).toBe(chain.stations[1]!.id)

    const editReason = await adjustmentReason()
    const refused = await adjust(external.agent, world.records[0]!.id, editReason)
    expect(refused.status).toBe(403)
    const resent = await external.agent.post(`/api/approvals/${chain.stations[1]!.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [chain.stations[2]!.id],
    })
    expect(resent.status, resent.text).toBe(200)
  })

  it('E3 · a static adjustment permission remains additive while the sheet is in flight', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    const edited = await adjust(world.approver.agent, world.records[0]!.id, await adjustmentReason())
    expect(edited.status, edited.text).toBe(200)
    const { rows } = await ownerPool().query<{ state: string; current_station_id: string }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(rows[0]).toEqual({ state: 'at_station', current_station_id: world.final.id })
    const events = await ownerPool().query<{ event_type: string }>(
      'SELECT event_type FROM approval_instance_event WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)',
      [sheet.id],
    )
    expect(events.rows).toEqual([{ event_type: 'changed_after_submit' }])
  })

  it('E4 · a delegate gets the same temporary edit right and the audit records acting_for', async () => {
    const world = await seedRoutingWorld(app)
    const { middle, actor: holder } = await internalMiddle(app, world, 8304)
    const { sheet } = await returnSheetToMiddle(world, middle, holder)
    const delegate = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const { rows: todayRows } = await ownerPool().query<{ day: string }>(
      'SELECT CURRENT_DATE::text AS day',
    )
    await seedDelegationFixture({
      from: holder.userAccountId,
      to: delegate.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: middle.id,
      fromDate: todayRows[0]!.day,
      toDate: todayRows[0]!.day,
      reason: 'تغطية مؤقتة',
    })

    const edited = await adjust(delegate.agent, world.records[0]!.id, await adjustmentReason())
    expect(edited.status, edited.text).toBe(200)
    const audit = await lastEditAudit(world.records[0]!.id)
    expect(audit[0]?.after.workflow_edit).toMatchObject({
      instance_id: expect.any(String),
      cycle: 1,
      acting_for_user_id: holder.userAccountId,
    })
    const { rows: event } = await ownerPool().query<{ details: Record<string, any> }>(
      `SELECT details FROM approval_instance_event
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)
          AND event_type = 'returned_holder_edit'`,
      [sheet.id],
    )
    expect(event[0]?.details.acting_for_user_id).toBe(holder.userAccountId)
  })

  it('returned authority covers manual entry and audits the newly created record', async () => {
    const world = await seedRoutingWorld(app)
    const { middle, actor } = await internalMiddle(app, world, 8305)
    const { sheet } = await returnSheetToMiddle(world, middle, actor)
    const person = await seedPersonFixture({ n: 8305 })
    const contract = await seedContractFixture({
      n: 8305,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: [] })
    const grant = await withTransaction((tx) => mayEditViaWorkflow({
      tx, legalEntityId: world.org.legalEntityId, contractId: contract.id, entryDate: '2026-09-01',
      actorId: actor.userAccountId, realm: 'staff',
    }))
    expect(grant).toMatchObject({ instanceId: expect.any(String), cycle: 1 })
    const created = await actor.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-09-01',
      // A SEGMENT, not a total (PD-673 R1/D7). The `seconds` arm of the online shape is gone —
      // a day with no clock cannot be recorded, because an hours-only record is refused at
      // COMMIT once the cut-over date is set. 08:00→16:00 is the same 28,800 s the old body
      // asked for, so the authority question this test is about is unchanged; only the way a
      // day is stated has moved.
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      accepted_suggestion: false,
      suggested_seconds: null,
      reason_code_id: await adjustmentReason(),
      note: null,
    })
    expect(created.status, created.text).toBe(201)
    const recordId = created.body.record.id as string
    const { rows: audit } = await ownerPool().query<{ after: Record<string, any> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'attendance_record' AND entity_id = $1
          AND action = 'create' ORDER BY at DESC, id DESC LIMIT 1`, [recordId],
    )
    expect(audit[0]?.after.workflow_edit).toMatchObject({ instance_id: expect.any(String), cycle: 1 })
    const { rows: events } = await ownerPool().query<{ event_type: string; details: Record<string, any> }>(
      `SELECT event_type, details FROM approval_instance_event
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)`, [sheet.id],
    )
    expect(events).toContainEqual(expect.objectContaining({
      event_type: 'returned_holder_edit',
      details: expect.objectContaining({
        rows: [expect.objectContaining({ attendance_record_id: recordId, before: null })],
      }),
    }))
  })

  it('returned authority covers accept-out-of-roster on a rest-day record', async () => {
    const world = await seedRoutingWorld(app)
    await seedAttendanceRuleLayer()
    const { middle, actor } = await internalMiddle(app, world, 8306)
    await returnSheetToMiddle(world, middle, actor)
    const person = await seedPersonFixture({ n: 8306 })
    const contract = await seedContractFixture({
      n: 8306,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })
    await seedRosterCoverFixture({
      contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: [], restDates: ['2026-09-01'],
    })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: world.org.openDepartmentId,
      entryDate: '2026-09-01',
      deviceSeconds: 28_800,
    })
    expect(record.outOfRoster).toBe(true)
    const grant = await withTransaction((tx) => mayEditViaWorkflow({
      tx, legalEntityId: world.org.legalEntityId, contractId: contract.id, entryDate: '2026-09-01',
      actorId: actor.userAccountId, realm: 'staff',
    }))
    expect(grant).toMatchObject({ instanceId: expect.any(String), cycle: 1 })
    const accepted = await actor.agent.post(`/api/attendance/${record.id}/accept-out-of-roster`)
      .send({ reason_code_id: null, note: null })
    expect(accepted.status, accepted.text).toBe(200)
    const { rows: audit } = await ownerPool().query<{ after: Record<string, any> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'attendance_record' AND entity_id = $1
          AND after ? 'workflow_edit' ORDER BY at DESC, id DESC LIMIT 1`, [record.id],
    )
    expect(audit[0]?.after.workflow_edit).toMatchObject({ instance_id: expect.any(String), cycle: 1 })
  })

  it('returned authority covers a paste apply and stamps the adjustment audit', async () => {
    // PD-673 R8 / BR-16: the paste ceiling is the day's effective SEGMENT seconds. A totals-only
    // world would make a 7 h paste a raise over a 0 ceiling, so the day is seeded as the attended
    // 8 h day it is meant to be and the paste lands as an ordinary correction.
    const world = await seedRoutingWorld(app, ['2026-09-01'], { attendedSegmentSeconds: 28_800 })
    const { middle, actor } = await internalMiddle(app, world, 8307)
    await returnSheetToMiddle(world, middle, actor)
    const reasonCodeId = await adjustmentReason()
    const preview = await world.preparer.agent.post('/api/attendance/paste').send({
      department: world.org.openDepartmentId,
      period: '2026-09',
      anchor: { employment_contract_id: world.contract.id, day: 1 },
      block: [['7']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.totals.change).toBe(1)
    const applied = await actor.agent.post(`/api/attendance/paste/${preview.body.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: preview.body.totals.change,
    })
    expect(applied.status, applied.text).toBe(200)
    expect(applied.body.rows).toHaveLength(1)
    const recordId = applied.body.rows[0].record_id as string
    // A bare number on a day that already has a record is an ADJUSTMENT under R8, not a segment
    // replace, so the edit's own audit row is the `attendance_adjustment` one. The grant belongs
    // there rather than on the record's recompute audit, which is written by the payable hook and
    // says nothing about who acted.
    const { rows: audit } = await ownerPool().query<{ after: Record<string, any> }>(
      `SELECT ae.after FROM audit_event ae
         WHERE ae.entity_type = 'attendance_adjustment'
           AND ae.entity_id IN (SELECT id FROM attendance_adjustment WHERE attendance_record_id = $1)
         ORDER BY ae.at DESC, ae.id DESC LIMIT 1`, [recordId],
    )
    expect(audit[0]?.after.workflow_edit).toMatchObject({ instance_id: expect.any(String), cycle: 1 })
  })

  it('a returned grant on the contract department cannot authorize its record on another department sheet', async () => {
    const recordWorld = await seedRoutingWorld(app, ['2026-09-01'], { n: 8321 })
    const grantWorld = await seedRoutingWorld(app, ['2026-09-01'], { n: 8322 })
    const recordSheetSigned = await recordWorld.preparer.agent.post(`/api/daily-sheets/${recordWorld.sheets[0]!.id}/sign`).send({
      signed_by: null, note: null, route: [recordWorld.final.id],
    })
    expect(recordSheetSigned.status, recordSheetSigned.text).toBe(200)
    // A contract can move departments while its historical attendance rows stay on the
    // department/day where they were captured. The edit grant must follow that record row.
    await ownerPool().query('UPDATE employment_contract SET department_id = $2 WHERE id = $1', [
      recordWorld.contract.id, grantWorld.org.openDepartmentId,
    ])

    const { middle, actor } = await internalMiddle(app, grantWorld, 8322)
    await returnSheetToMiddle(grantWorld, middle, actor)
    const { rows: departmentProof } = await ownerPool().query<{
      contract_department_id: string
      record_department_id: string
    }>(
      `SELECT ec.department_id AS contract_department_id, ar.department_id AS record_department_id
         FROM employment_contract ec JOIN attendance_record ar ON ar.employment_contract_id = ec.id
        WHERE ar.id = $1`, [recordWorld.records[0]!.id],
    )
    expect(departmentProof[0]).toEqual({
      contract_department_id: grantWorld.org.openDepartmentId,
      record_department_id: recordWorld.org.openDepartmentId,
    })
    const misplacedGrant = await withTransaction((tx) => mayEditViaWorkflow({
      tx, legalEntityId: grantWorld.org.legalEntityId, contractId: recordWorld.contract.id,
      entryDate: '2026-09-01', actorId: actor.userAccountId, realm: 'staff',
    }))
    expect(misplacedGrant).toBeNull()
    const refused = await adjust(actor.agent, recordWorld.records[0]!.id, await adjustmentReason())
    expect(refused.status).toBe(403)
    const { rows: after } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1', [recordWorld.records[0]!.id],
    )
    expect(after[0]?.payable_seconds).toBe(28_800)
  })
})
