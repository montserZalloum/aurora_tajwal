import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedChainFixture, seedClientRepActor, seedStationActor } from '../../fixtures/p6/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { createEscalationJob } from '../../../src/surfaces/workflow/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import type { RoleCode } from '../../authz/matrix.js'
import { prepareAttendanceForApprovalFixture } from '../../workflow/approval-routing/fixtures.js'

/**
 * Re-pinned by PD-652: attendance SLA state belongs to the daily-sheet instance and
 * its current station. The record-level escalation assertions from the worker-item
 * model no longer describe attendance approval routing.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

type EscalationWorld = {
  sheetId: string
  clientId: string
  sheetDate: string
  departmentId: string
  recordId: string
  instanceId: string
  preparer: Awaited<ReturnType<typeof seedStationActor>>
  firstApprover: Awaited<ReturnType<typeof seedStationActor>>
  firstStationId: string
  secondStationId: string
  firstEscalationTarget:
    | Awaited<ReturnType<typeof seedStationActor>>
    | Awaited<ReturnType<typeof seedClientRepActor>>
  secondEscalationTarget: Awaited<ReturnType<typeof seedStationActor>>
}

async function seedInstanceAtFirstStation(
  n: number,
  firstEscalationRoleCode: RoleCode = 'hr',
): Promise<EscalationWorld> {
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: '2026-05-05',
    payableSeconds: 8 * 3600,
    deviceSeconds: 8 * 3600,
  })
  const sheet = await seedDailySheetFixture({
    departmentId: org.openDepartmentId,
    siteId: org.siteId,
    sheetDate: '2026-05-05',
  })
  await prepareAttendanceForApprovalFixture({
    contractIds: [contract.id],
    periods: ['2026-05'],
    legalEntityId: org.legalEntityId,
  })

  const preparer = await seedStationActor(app, {
    roleCode: 'site_supervisor',
    scopes: [
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'legal_entity', ref: org.legalEntityId },
    ],
    permissions: ['attendance.attendance_record.manage', 'workflow.approval.act', 'workflow.approval.read'],
  })
  const firstApprover = await seedStationActor(app, {
    roleCode: 'department_head',
    scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    permissions: ['workflow.approval.act', 'workflow.approval.read'],
  })
  const firstEscalationTarget = firstEscalationRoleCode === 'external_client_rep'
    ? await seedClientRepActor(app, { n, clientId: org.clientId })
    : await seedStationActor(app, {
        roleCode: firstEscalationRoleCode,
        scopes: [{ kind: 'department', ref: org.openDepartmentId }],
      })
  const secondEscalationTarget = await seedStationActor(app, {
    roleCode: 'payroll_accountant',
    scopes: [{ kind: 'department', ref: org.openDepartmentId }],
  })

  const chain = await seedChainFixture({
    n,
    scopeKind: 'client',
    scopeRef: org.clientId,
    clientApprovalEnabled: false,
    validFrom: '2026-01-01',
    stations: [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      {
        sequence: 2,
        stationKind: 'supervisor',
        roleCode: 'department_head',
        turnaroundSlaHours: 24,
        escalatesToRoleCode: firstEscalationRoleCode,
      },
      {
        sequence: 3,
        stationKind: 'hr',
        roleCode: 'hr',
        turnaroundSlaHours: 24,
        escalatesToRoleCode: 'payroll_accountant',
      },
      { sequence: 4, stationKind: 'payroll_intake', roleCode: 'payroll_accountant' },
    ],
  })
  const firstStation = chain.stations[1]
  const secondStation = chain.stations[2]
  if (!firstStation || !secondStation) throw new Error('escalation fixture: expected two approval stations')

  const sign = await preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
    signed_by: null,
    note: null,
    route: [firstStation.id],
  })
  if (sign.status !== 200) throw new Error(`escalation fixture: sheet sign failed (${sign.status}): ${sign.text}`)

  const { rows: instances } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM approval_instance WHERE daily_sheet_id = $1 AND state = \'at_station\'',
    [sheet.id],
  )
  const instanceId = instances[0]?.id
  if (!instanceId) throw new Error('escalation fixture: the signed sheet has no active instance')

  return {
    sheetId: sheet.id,
    clientId: org.clientId,
    sheetDate: '2026-05-05',
    departmentId: org.openDepartmentId,
    recordId: record.id,
    instanceId,
    preparer,
    firstApprover,
    firstStationId: firstStation.id,
    secondStationId: secondStation.id,
    firstEscalationTarget,
    secondEscalationTarget,
  }
}

async function setInstanceStationAge(instanceId: string, since: Date): Promise<void> {
  await ownerPool().query(
    'UPDATE approval_instance SET current_station_since = $2::timestamptz WHERE id = $1',
    [instanceId, since.toISOString()],
  )
}

async function notificationCount(userAccountId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM notification
      WHERE kind = 'sla_breach' AND recipient_user_id = $1`,
    [userAccountId],
  )
  return Number(rows[0]?.n ?? '0')
}

describe('gates/p6 · escalation-idempotent for daily-sheet instances', () => {
  it('stamps and notifies one station breach once, even when the same sweep is rerun', async () => {
    const world = await seedInstanceAtFirstStation(9601)
    const asOf = new Date('2026-05-10T12:00:00Z')
    await setInstanceStationAge(world.instanceId, new Date(asOf.getTime() - 25 * 3_600_000))

    const first = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    const second = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(first).toBe(1)
    expect(second).toBe(0)
    expect(await notificationCount(world.firstEscalationTarget.userAccountId)).toBe(1)
    const { rows: notificationRows } = await ownerPool().query<{ body_ar: string }>(
      `SELECT body_ar FROM notification
        WHERE kind = 'sla_breach' AND recipient_user_id = $1 AND entity_id = $2`,
      [world.firstEscalationTarget.userAccountId, world.sheetId],
    )
    expect(notificationRows[0]?.body_ar).toContain('05/05/2026')
    expect(notificationRows[0]?.body_ar).not.toContain('2026-05-05')

    const { rows } = await ownerPool().query<{ escalated_at: Date | null; current_station_id: string | null }>(
      'SELECT escalated_at, current_station_id FROM approval_instance WHERE id = $1',
      [world.instanceId],
    )
    expect(rows[0]?.current_station_id).toBe(world.firstStationId)
    expect(rows[0]?.escalated_at?.toISOString()).toBe(asOf.toISOString())
  })

  it('routes an escalation to an external role holder through the client portal', async () => {
    const world = await seedInstanceAtFirstStation(9610, 'external_client_rep')
    const asOf = new Date('2026-05-10T12:00:00Z')
    await setInstanceStationAge(world.instanceId, new Date(asOf.getTime() - 25 * 3_600_000))

    const escalated = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(escalated).toBe(1)
    const { rows } = await ownerPool().query<{ link: string | null }>(
      `SELECT link FROM notification
        WHERE kind = 'sla_breach' AND recipient_user_id = $1 AND entity_id = $2`,
      [world.firstEscalationTarget.userAccountId, world.sheetId],
    )
    expect(rows).toEqual([{
      link: `/portal/client-daily?department_id=${world.departmentId}&date=${world.sheetDate}`,
    }])
  })

  it('does not re-notify a sheet that remains at the same station on the next day', async () => {
    const world = await seedInstanceAtFirstStation(9602)
    const day1 = new Date('2026-05-10T12:00:00Z')
    await setInstanceStationAge(world.instanceId, new Date(day1.getTime() - 25 * 3_600_000))

    expect(await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, day1.toISOString()))).toBe(1)
    expect(await notificationCount(world.firstEscalationTarget.userAccountId)).toBe(1)

    const day2 = new Date(day1.getTime() + 24 * 3_600_000)
    expect(await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, day2.toISOString()))).toBe(0)
    expect(await notificationCount(world.firstEscalationTarget.userAccountId)).toBe(1)

    const { rows } = await ownerPool().query<{ escalated_at: Date | null }>(
      'SELECT escalated_at FROM approval_instance WHERE id = $1',
      [world.instanceId],
    )
    expect(rows[0]?.escalated_at?.toISOString()).toBe(day1.toISOString())
  })

  it('re-arms the SLA clock on a real station move, then notifies the new station target', async () => {
    const world = await seedInstanceAtFirstStation(9603)
    const asOf1 = new Date('2026-05-10T12:00:00Z')
    await setInstanceStationAge(world.instanceId, new Date(asOf1.getTime() - 25 * 3_600_000))
    expect(await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf1.toISOString()))).toBe(1)
    expect(await notificationCount(world.firstEscalationTarget.userAccountId)).toBe(1)

    const moved = await world.firstApprover.agent.post(`/api/approvals/${world.firstStationId}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: world.sheetId,
      decision: 'approve',
      route: [world.secondStationId],
    })
    expect(moved.status, moved.text).toBe(200)

    const { rows: afterMove } = await ownerPool().query<{
      state: string
      current_station_id: string | null
      current_station_since: Date | null
      escalated_at: Date | null
    }>(
      'SELECT state, current_station_id, current_station_since, escalated_at FROM approval_instance WHERE id = $1',
      [world.instanceId],
    )
    expect(afterMove[0]?.state).toBe('at_station')
    expect(afterMove[0]?.current_station_id).toBe(world.secondStationId)
    expect(afterMove[0]?.current_station_since).not.toBeNull()
    expect(afterMove[0]?.escalated_at).toBeNull()

    const asOf2 = new Date(asOf1.getTime() + 2 * 24 * 3_600_000)
    await setInstanceStationAge(world.instanceId, new Date(asOf2.getTime() - 25 * 3_600_000))
    expect(await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf2.toISOString()))).toBe(1)
    expect(await notificationCount(world.secondEscalationTarget.userAccountId)).toBe(1)

    const { rows: actionRows } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1
          AND decision = 'approve' AND station_id = $2`,
      [world.sheetId, world.firstStationId],
    )
    expect(actionRows[0]?.n).toBe(1)
  })

  it('restarts the receiving station SLA clock after a return', async () => {
    const world = await seedInstanceAtFirstStation(9604)
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_SLA_RETURN' })
    const hrActor = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.departmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })

    const movedForward = await world.firstApprover.agent.post(`/api/approvals/${world.firstStationId}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: world.sheetId,
      decision: 'approve',
      route: [world.secondStationId],
    })
    expect(movedForward.status, movedForward.text).toBe(200)
    const returned = await hrActor.agent.post(`/api/approvals/daily_sheet/${world.sheetId}/reject`).send({
      station_id: world.secondStationId,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(returned.status, returned.text).toBe(200)
    expect(returned.body.moved_to_station?.id).toBe(world.firstStationId)

    const { rows: position } = await ownerPool().query<{
      state: string
      current_station_id: string | null
      current_station_since: Date | null
      escalated_at: Date | null
    }>(
      'SELECT state, current_station_id, current_station_since, escalated_at FROM approval_instance WHERE id = $1',
      [world.instanceId],
    )
    expect(position[0]?.state).toBe('returned')
    expect(position[0]?.current_station_id).toBe(world.firstStationId)
    expect(position[0]?.current_station_since).not.toBeNull()
    expect(position[0]?.escalated_at).toBeNull()

    const since = position[0]!.current_station_since!.getTime()
    const beforeSla = new Date(since + 23 * 3_600_000)
    expect(
      await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, beforeSla.toISOString())),
    ).toBe(0)
    const afterSla = new Date(since + 25 * 3_600_000)
    expect(
      await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, afterSla.toISOString())),
    ).toBe(1)
    expect(await notificationCount(world.firstEscalationTarget.userAccountId)).toBe(1)
  })
})
