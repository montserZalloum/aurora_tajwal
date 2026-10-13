import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DomainError } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { createChainService } from '../../../src/surfaces/workflow/index.js'
import { isAttendanceChainValid } from '../../../src/surfaces/workflow/chain.service.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { isClientFinalAttendanceDay } from '../../../src/kernel/approval/client-final-attendance.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedDepartmentFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedClientRepActor, seedStationActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, prepareAttendanceForApprovalFixture, seedRoutingWorld } from './fixtures.js'

// PD-720: the attendance chain of a department-day is the department's own chain, else its
// site's, else its client's. These cases drive the real engine: resolution, dated fallback,
// refusal of an invalid override, two departments of one client on different paths, pinning,
// the payroll predicate, the chain-management rules, and the client-final readers.

const SHEET_DATE = '2026-09-01'

type World = Awaited<ReturnType<typeof seedRoutingWorld>>

async function sign(agent: Agent, sheetId: string, route: string[]) {
  return agent.post(`/api/daily-sheets/${sheetId}/sign`).send({ signed_by: null, note: null, route })
}

async function act(agent: Agent, stationId: string, sheetId: string, route: string[]) {
  const response = await agent.post(`/api/approvals/${stationId}/act`).send({
    subject_kind: 'daily_sheet', subject_ref: sheetId, decision: 'approve', route,
  })
  expect(response.status, response.text).toBe(200)
  return response
}

async function instanceOf(sheetId: string) {
  const { rows } = await ownerPool().query<{
    cycle: number
    chain_id: string
    state: string
    current_station_id: string | null
  }>(
    `SELECT cycle, chain_id, state, current_station_id FROM approval_instance
      WHERE daily_sheet_id = $1 ORDER BY cycle`,
    [sheetId],
  )
  return rows
}

async function pathOf(sheetId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ station_id: string }>(
    `SELECT step.station_id FROM approval_instance_step step
       JOIN approval_instance instance ON instance.id = step.instance_id
      WHERE instance.daily_sheet_id = $1 ORDER BY step.ordinal`,
    [sheetId],
  )
  return rows.map((row) => row.station_id)
}

async function resolveFor(world: World, departmentId = world.org.openDepartmentId, entryDate = SHEET_DATE) {
  return createChainService().resolve({ legalEntityId: world.org.legalEntityId, departmentId, entryDate })
}

async function captureError(work: () => Promise<unknown>): Promise<DomainError> {
  try {
    await work()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error('expected a DomainError, but the call succeeded')
}

function fieldPaths(error: DomainError): Array<{ path: string; code: string }> {
  const fields = (error.details?.['fields'] as Array<{ path: string; code: string }> | undefined) ?? []
  return fields.map(({ path, code }) => ({ path, code }))
}

/** Four-station chain for a client whose departments take different paths. */
const FOUR_STATIONS = [
  { sequence: 1, stationKind: 'preparer' as const, roleCode: 'site_supervisor' as const },
  { sequence: 2, stationKind: 'supervisor' as const, roleCode: 'department_head' as const },
  { sequence: 3, stationKind: 'custom' as const, roleCode: 'project_manager' as const },
  { sequence: 4, stationKind: 'custom' as const, roleCode: 'hr' as const },
]

/** One attendance day, sheet and roster cover for a second department of the same site. */
async function seedSecondDepartmentDay(world: World, departmentId: string, n: number) {
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({ n, personId: person.id, siteId: world.org.siteId, departmentId })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: [] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId,
    entryDate: SHEET_DATE,
    payableSeconds: 28_800,
    deviceSeconds: 28_800,
    acceptOutOfRoster: false,
    segmentSeconds: 28_800,
  })
  const sheet = await seedDailySheetFixture({ departmentId, siteId: world.org.siteId, sheetDate: SHEET_DATE })
  await prepareAttendanceForApprovalFixture({
    contractIds: [contract.id],
    periods: ['2026-09'],
    legalEntityId: world.org.legalEntityId,
  })
  return { record, sheet }
}

describe('S · department and site chain overrides (PD-720)', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('1 · resolves department before site before client, and each level once the more specific one is gone', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8601 })
    const site = await seedChainFixture({
      n: 8602,
      scopeKind: 'site',
      scopeRef: world.org.siteId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'site_manager' },
      ],
    })
    const department = await seedChainFixture({
      n: 8603,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
        { sequence: 3, stationKind: 'custom', roleCode: 'hr' },
      ],
    })

    const onDepartment = await resolveFor(world)
    expect(onDepartment.chain.id).toBe(department.chainId)
    expect(onDepartment.stations).toHaveLength(3)

    await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [department.chainId])
    await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [department.chainId])
    expect((await resolveFor(world)).chain.id).toBe(site.chainId)

    await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [site.chainId])
    await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [site.chainId])
    expect((await resolveFor(world)).chain.id).toBe(world.chain.chainId)
  })

  it('2 · a department chain ended from a date falls back to the client chain on and after that date', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8611 })
    const ended = await seedChainFixture({
      n: 8612,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      validTo: '2026-09-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })

    expect((await resolveFor(world, world.org.openDepartmentId, '2026-08-31')).chain.id).toBe(ended.chainId)
    expect((await resolveFor(world, world.org.openDepartmentId, '2026-09-01')).chain.id).toBe(world.chain.chainId)
  })

  it('3 · an invalid department override is refused with reason invalid and never falls back to the valid client chain', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8621 })
    // `hr` holds no attendance.attendance_record.manage, so it cannot be the preparer (§6.3).
    const override = await seedChainFixture({
      n: 8622,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'hr' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    expect(await isAttendanceChainValid(ownerPool(), world.chain.chainId)).toBe(true)

    const error = await captureError(() => resolveFor(world))
    expect(error.code).toBe('ChainNotResolved')
    expect(error.details).toMatchObject({
      reason: 'invalid',
      department_id: world.org.openDepartmentId,
      entry_date: SHEET_DATE,
      chain_id: override.chainId,
      scope_kind: 'department',
    })
    expect(fieldPaths(error)).toContainEqual({ path: 'stations.0.role_id', code: 'preparer_cannot_sign' })

    const signed = await sign(world.preparer.agent, world.sheets[0]!.id, [world.final.id])
    expect(signed.status, signed.text).toBe(409)
    expect(signed.body.code).toBe('ApprovalChainMissing')
    expect(signed.body.message_ar).toContain('غير صالحة')
    expect(signed.body.message_ar).toContain('قسم')
    expect(await instanceOf(world.sheets[0]!.id)).toEqual([])
  })

  it('3b · a department with no chain at any level is refused with reason missing', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8631 })
    await ownerPool().query("UPDATE approval_chain SET valid_to = DATE '2026-01-02' WHERE id = $1", [world.chain.chainId])
    const error = await captureError(() => resolveFor(world))
    expect(error.code).toBe('ChainNotResolved')
    expect(error.details).toEqual({
      reason: 'missing',
      department_id: world.org.openDepartmentId,
      entry_date: SHEET_DATE,
    })
  })

  it('4 · two departments of one client follow their own paths end to end, and a reject goes one step back on the sheet path', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8641 })
    const deptB = await seedDepartmentFixture({ n: 8641, siteId: world.org.siteId, code: 'DPT-B-8641' })
    // Department A (the world's) overrides the client chain with a three-station path.
    const overrideA = await seedChainFixture({
      n: 8642,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head' },
        { sequence: 3, stationKind: 'custom', roleCode: 'hr' },
      ],
    })
    // Department B keeps the client chain, reshaped to four stations.
    const clientB = await configureRoutingChain(world, 8643, FOUR_STATIONS)
    const dayB = await seedSecondDepartmentDay(world, deptB.id, 8644)

    const hrA = await seedStationActor(app, { roleCode: 'hr', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }], permissions: ['workflow.approval.act', 'workflow.approval.read', 'workflow.approval.reject'] })
    const headB = await seedStationActor(app, { roleCode: 'department_head', scopes: [{ kind: 'department', ref: deptB.id }], permissions: ['workflow.approval.act', 'workflow.approval.reject', 'workflow.approval.read'] })
    const projectManagerB = await seedStationActor(app, { roleCode: 'project_manager', scopes: [{ kind: 'department', ref: deptB.id }], permissions: ['workflow.approval.act', 'workflow.approval.read'] })
    const hrB = await seedStationActor(app, { roleCode: 'hr', scopes: [{ kind: 'department', ref: deptB.id }], permissions: ['workflow.approval.act', 'workflow.approval.read', 'workflow.approval.reject'] })
    const sheetA = world.sheets[0]!

    // Department A: sign to station 2, approve to station 3, reject at station 3.
    expect((await sign(world.preparer.agent, sheetA.id, [overrideA.stations[1]!.id])).status).toBe(200)
    await act(world.approver.agent, overrideA.stations[1]!.id, sheetA.id, [overrideA.stations[2]!.id])
    const rejected = await hrA.agent.post(`/api/approvals/daily_sheet/${sheetA.id}/reject`).send({
      station_id: overrideA.stations[2]!.id,
      reason_code_id: await seedReasonCode({ domain: 'workflow', code: 'ROUTING_RETURN' }),
      note: null,
    })
    expect(rejected.status, rejected.text).toBe(200)
    const [instanceA] = await instanceOf(sheetA.id)
    expect(instanceA).toMatchObject({ chain_id: overrideA.chainId, state: 'returned', current_station_id: overrideA.stations[1]!.id })
    // The return re-enters station 2 as a new step: the path is A's own three stations, then 2 again.
    expect(await pathOf(sheetA.id)).toEqual([...overrideA.stations.map((station) => station.id), overrideA.stations[1]!.id])

    // Department B: four stations on the client chain, approved to completion.
    expect((await sign(world.preparer.agent, dayB.sheet.id, [clientB.stations[1]!.id])).status).toBe(200)
    await act(headB.agent, clientB.stations[1]!.id, dayB.sheet.id, [clientB.stations[2]!.id])
    await act(projectManagerB.agent, clientB.stations[2]!.id, dayB.sheet.id, [clientB.stations[3]!.id])
    await act(hrB.agent, clientB.stations[3]!.id, dayB.sheet.id, [])
    const [instanceB] = await instanceOf(dayB.sheet.id)
    expect(instanceB).toMatchObject({ chain_id: clientB.chainId, state: 'completed' })
    expect(await pathOf(dayB.sheet.id)).toEqual(clientB.stations.map((station) => station.id))
  })

  it('5 · an override created after a sheet is signed does not move it, and a new cycle re-resolves to the override', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8651 })
    const sheet = world.sheets[0]!
    expect((await sign(world.preparer.agent, sheet.id, [world.final.id])).status).toBe(200)
    expect((await instanceOf(sheet.id))[0]).toMatchObject({ chain_id: world.chain.chainId, state: 'at_station' })

    const override = await seedChainFixture({
      n: 8652,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'hr' },
      ],
    })
    const [inFlight] = await instanceOf(sheet.id)
    expect(inFlight).toMatchObject({ chain_id: world.chain.chainId, current_station_id: world.final.id })

    await act(world.approver.agent, world.final.id, sheet.id, [])
    const [completed] = await instanceOf(sheet.id)
    expect(completed).toMatchObject({ chain_id: world.chain.chainId, state: 'completed' })

    // A correction after completion starts cycle 2, which resolves the override.
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P4_APPROVAL_CHANGE' })
    const { rows } = await ownerPool().query<{ version: number }>('SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id])
    const corrected = await world.approver.agent.post(`/api/attendance/${world.records[0]!.id}/adjustments`).send({
      kind: 'approved_reduction',
      to_seconds: { seconds: 25_200 },
      reason_code_id: reasonCodeId,
      note: 'خصم متفق عليه',
      override_id: null,
      expected_version: rows[0]!.version,
    })
    expect(corrected.status, corrected.text).toBe(200)
    const instances = await instanceOf(sheet.id)
    expect(instances).toHaveLength(2)
    expect(instances[1]).toMatchObject({
      cycle: 2,
      chain_id: override.chainId,
      state: 'returned',
      current_station_id: override.stations[0]!.id,
    })
  })

  it('6 · the payroll predicate reports no_chain for a department whose override is invalid while the client chain is valid', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8661 })
    await seedChainFixture({
      n: 8662,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'hr' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    expect(await isAttendanceChainValid(ownerPool(), world.chain.chainId)).toBe(true)
    const approvals = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: world.org.legalEntityId,
      fromDate: '2026-09-01',
      toDate: '2026-09-30',
      departmentId: world.org.openDepartmentId,
    })
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({ attendance_record_id: world.records[0]!.id, approved: false, reason: 'no_chain' })
  })

  it('6b · the payroll predicate approves a day whose department override completed', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8671 })
    const override = await seedChainFixture({
      n: 8672,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    const sheet = world.sheets[0]!
    expect((await sign(world.preparer.agent, sheet.id, [override.stations[1]!.id])).status).toBe(200)
    await act(world.approver.agent, override.stations[1]!.id, sheet.id, [])
    expect((await instanceOf(sheet.id))[0]).toMatchObject({ chain_id: override.chainId, state: 'completed' })
    const approvals = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: world.org.legalEntityId,
      fromDate: '2026-09-01',
      toDate: '2026-09-30',
      departmentId: world.org.openDepartmentId,
    })
    expect(approvals[0]).toMatchObject({ approved: true, reason: 'approved' })
  })

  it('7a · refuses an unknown, archived, cross-entity or closed scope_ref at each level', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8681 })
    const stations = [
      { sequence: 1, role_id: world.origin.roleId, station_kind: 'preparer' as const, required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
      { sequence: 2, role_id: world.final.roleId, station_kind: 'custom' as const, required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
    ]
    const by = { actorId: world.preparer.userAccountId, actorRole: 'super_admin', realm: 'staff' as const, requestId: 's-7a', legalEntityId: world.org.legalEntityId }
    const attempt = (scopeKind: 'client' | 'site' | 'department', scopeRef: string, validFrom = '2026-01-01', context = by) =>
      captureError(() => createChainService().create({ scope_kind: scopeKind, scope_ref: scopeRef, name_ar: 'سلسلة اختبار', valid_from: validFrom, stations }, context))

    const unknownClient = await attempt('client', 'CST-NOT-HERE')
    expect(fieldPaths(unknownClient)).toContainEqual({ path: 'scope_ref', code: 'client_not_found' })
    const unknownSite = await attempt('site', 'STE-NOT-HERE')
    expect(fieldPaths(unknownSite)).toContainEqual({ path: 'scope_ref', code: 'site_not_found' })
    const unknownDepartment = await attempt('department', 'DEPT-NOT-HERE')
    expect(fieldPaths(unknownDepartment)).toContainEqual({ path: 'scope_ref', code: 'department_not_found' })

    const crossEntity = await attempt('department', world.org.openDepartmentId, '2026-01-01', { ...by, legalEntityId: 'LE-OTHER-ENTITY' })
    expect(fieldPaths(crossEntity)).toContainEqual({ path: 'scope_ref', code: 'department_not_found' })

    await ownerPool().query('UPDATE site SET archived_at = now() WHERE id = $1', [world.org.siteId])
    const archivedSite = await attempt('site', world.org.siteId)
    expect(fieldPaths(archivedSite)).toContainEqual({ path: 'scope_ref', code: 'site_not_found' })
    await ownerPool().query('UPDATE client SET archived_at = now() WHERE id = $1', [world.org.clientId])
    const archivedClient = await attempt('client', world.org.clientId)
    expect(fieldPaths(archivedClient)).toContainEqual({ path: 'scope_ref', code: 'client_not_found' })

    const closedOnStart = await attempt('department', world.org.closedDepartmentId, '2026-04-01')
    expect(fieldPaths(closedOnStart)).toContainEqual({ path: 'scope_ref', code: 'department_not_found' })
    expect(closedOnStart.messageAr).toBe('فشل التحقق من صحة الطلب')
    const closedBefore = await createChainService().create({
      scope_kind: 'department', scope_ref: world.org.closedDepartmentId, name_ar: 'سلسلة قسم مغلق', valid_from: '2026-02-01', stations,
    }, { ...by, legalEntityId: world.org.legalEntityId })
    expect(closedBefore.scope_kind).toBe('department')
  })

  it('7b · refuses an overlap within one scope and allows an overlap across levels', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8691 })
    const stations = [
      { sequence: 1, role_id: world.origin.roleId, station_kind: 'preparer' as const, required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
      { sequence: 2, role_id: world.final.roleId, station_kind: 'custom' as const, required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
    ]
    const by = { actorId: world.preparer.userAccountId, actorRole: 'super_admin', realm: 'staff' as const, requestId: 's-7b', legalEntityId: world.org.legalEntityId }

    const overlap = await captureError(() => createChainService().create({
      scope_kind: 'client', scope_ref: world.org.clientId, name_ar: 'سلسلة متداخلة', valid_from: '2026-06-01', stations,
    }, by))
    expect(overlap.messageAr).toBe('فشل التحقق من صحة الطلب')
    const [overlapField] = overlap.details['fields'] as Array<{ path: string; code: string; message_ar: string }>
    expect(overlapField).toMatchObject({ path: 'valid_from', code: 'overlap' })
    expect(overlapField?.message_ar).toBe('تتداخل فترة السريان مع سلسلة اعتماد قائمة لنفس النطاق')

    const crossLevel = await createChainService().create({
      scope_kind: 'department', scope_ref: world.org.openDepartmentId, name_ar: 'سلسلة قسم', valid_from: '2026-06-01', stations,
    }, by)
    expect((await resolveFor(world)).chain.id).toBe(crossLevel.id)
  })

  it('7c · refuses to end a client chain or to end on a bad date, and an ended site chain falls back to the client chain', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8701 })
    const by = { actorId: world.preparer.userAccountId, actorRole: 'super_admin', realm: 'staff' as const, requestId: 's-7c', legalEntityId: world.org.legalEntityId }
    const clientRefusal = await captureError(() => createChainService().end(world.chain.chainId, { valid_to: '2026-12-31' }, by))
    expect(fieldPaths(clientRefusal)).toContainEqual({ path: 'scope_kind', code: 'client_chain_cannot_end' })

    const site = await seedChainFixture({
      n: 8702,
      scopeKind: 'site',
      scopeRef: world.org.siteId,
      clientApprovalEnabled: false,
      validFrom: '2026-03-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'site_manager' },
      ],
    })
    for (const validTo of ['2026-03-01', '2026-02-01']) {
      const refusal = await captureError(() => createChainService().end(site.chainId, { valid_to: validTo }, by))
      expect(fieldPaths(refusal)).toContainEqual({ path: 'valid_to', code: 'end_date' })
    }
    expect((await resolveFor(world)).chain.id).toBe(site.chainId)

    const ended = await createChainService().end(site.chainId, { valid_to: '2026-08-01' }, by)
    expect(ended.valid_to).toBe('2026-08-01')
    const { rows: audit } = await ownerPool().query<{ action: string; entity_type: string }>(
      `SELECT action, entity_type FROM audit_event WHERE entity_id = $1 ORDER BY at`,
      [site.chainId],
    )
    expect(audit).toContainEqual({ action: 'update', entity_type: 'approval_chain' })
    expect((await resolveFor(world, world.org.openDepartmentId, '2026-07-31')).chain.id).toBe(site.chainId)
    expect((await resolveFor(world, world.org.openDepartmentId, '2026-08-01')).chain.id).toBe(world.chain.chainId)
  })

  it('7d · archives an unused override: it stops resolving, its dates are free, the reads drop it, and an approval-named chain is refused', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8711 })
    const by = { actorId: world.preparer.userAccountId, actorRole: 'super_admin', realm: 'staff' as const, requestId: 's-7d', legalEntityId: world.org.legalEntityId }
    const stations = [
      { sequence: 1, role_id: world.origin.roleId, station_kind: 'preparer' as const, required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
      { sequence: 2, role_id: world.final.roleId, station_kind: 'custom' as const, required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
    ]
    const unused = await createChainService().create({
      scope_kind: 'department', scope_ref: world.org.openDepartmentId, name_ar: 'سلسلة تجريبية', valid_from: '2026-01-01', stations,
    }, by)
    expect((await resolveFor(world)).chain.id).toBe(unused.id)

    // Tenancy: an archive written for another legal entity finds no chain and archives nothing.
    await expect(createChainService().remove(unused.id, { ...by, legalEntityId: 'LE-OTHER-ENTITY' }))
      .rejects.toThrow('does not exist')
    const { rows: stillLive } = await ownerPool().query('SELECT 1 FROM approval_chain WHERE id = $1 AND archived_at IS NULL', [unused.id])
    expect(stillLive).toHaveLength(1)

    await createChainService().remove(unused.id, by)
    // The row and its stations stay (no hard delete, INV-10); the archive stamps who did it.
    const { rows: kept } = await ownerPool().query<{ archived_at: Date | null; archived_by: string | null }>(
      'SELECT archived_at, archived_by FROM approval_chain WHERE id = $1', [unused.id])
    expect(kept).toEqual([{ archived_at: expect.any(Date), archived_by: by.actorId }])
    const { rows: stationRows } = await ownerPool().query('SELECT 1 FROM approval_station WHERE chain_id = $1', [unused.id])
    expect(stationRows).toHaveLength(2)
    const { rows: archiveAudit } = await ownerPool().query<{ action: string }>(
      `SELECT action FROM audit_event WHERE entity_type = 'approval_chain' AND entity_id = $1 AND action = 'archive'`,
      [unused.id],
    )
    expect(archiveAudit).toEqual([{ action: 'archive' }])

    // The archived override stops resolving: the department falls back to the client chain.
    expect((await resolveFor(world)).chain.id).toBe(world.chain.chainId)
    // An archived chain answers as not found to every address by id, including a second archive.
    await expect(createChainService().get(unused.id)).rejects.toThrow('does not exist')
    await expect(createChainService().end(unused.id, { valid_to: '2026-09-02' }, by)).rejects.toThrow('does not exist')
    await expect(createChainService().remove(unused.id, by)).rejects.toThrow('does not exist')
    // The list and the tree no longer show it; the department inherits the client chain in the tree.
    const listed = await createChainService().list({ client_id: world.org.clientId, page: 1, limit: 50 }, world.org.legalEntityId)
    expect(listed.rows.map((row) => row.id)).not.toContain(unused.id)
    const tree = await createChainService().tree({ client_id: world.org.clientId, date: SHEET_DATE }, world.org.legalEntityId)
    const treeDepartment = tree!.sites.flatMap((site) => site.departments).find((department) => department.id === world.org.openDepartmentId)
    expect(treeDepartment).toMatchObject({
      own_chain: null,
      effective: { source: 'client', chain: { id: world.chain.chainId } },
    })

    // Its dates are free again: a new version on the same scope and start is accepted (the EXCLUDE
    // ignores archived rows), and it is the one that resolves.
    const again = await createChainService().create({
      scope_kind: 'department', scope_ref: world.org.openDepartmentId, name_ar: 'سلسلة جديدة', valid_from: '2026-01-01', stations,
    }, by)
    expect(again.id).not.toBe(unused.id)
    expect((await resolveFor(world)).chain.id).toBe(again.id)

    // An approval names the new chain: it cannot be archived, and the client chain cannot either.
    expect((await sign(world.preparer.agent, world.sheets[0]!.id, [again.stations[1]!.id])).status).toBe(200)
    const refusal = await captureError(() => createChainService().remove(again.id, by))
    expect(fieldPaths(refusal)).toContainEqual({ path: 'chain_id', code: 'chain_in_use' })
    const clientRefusal = await captureError(() => createChainService().remove(world.chain.chainId, by))
    expect(fieldPaths(clientRefusal)).toContainEqual({ path: 'scope_kind', code: 'client_chain_cannot_end' })
    const ended = await createChainService().end(again.id, { valid_to: '2026-09-02' }, by)
    expect(ended.valid_to).toBe('2026-09-02')
  })

  // PD-720 §2: a configuration change never moves an in-flight instance and never invalidates a
  // completed one. Only a day with no live instance is judged by today's effective chain.
  describe('configuration changes after a sheet has an instance', () => {
    const preparerManage = 'attendance.attendance_record.manage'

    async function revokeManage(roleId: string) {
      await ownerPool().query(
        `DELETE FROM role_permission rp USING permission p
          WHERE rp.permission_id = p.id AND rp.role_id = $1 AND p.code = $2`,
        [roleId, preparerManage],
      )
    }

    async function dayApproval(world: World) {
      const [row] = await readAttendanceDayApprovals(ownerPool(), {
        legalEntityId: world.org.legalEntityId,
        fromDate: '2026-09-01',
        toDate: '2026-09-30',
        departmentId: world.org.openDepartmentId,
      })
      return row
    }

    async function seedOverride(world: World, n: number) {
      return seedChainFixture({
        n,
        scopeKind: 'department',
        scopeRef: world.org.openDepartmentId,
        clientApprovalEnabled: false,
        validFrom: '2026-01-01',
        stations: [
          { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
          { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
        ],
      })
    }

    it('(a) a completed sheet stays approved after its department override becomes invalid', async () => {
      const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8801 })
      const override = await seedOverride(world, 8802)
      const sheet = world.sheets[0]!
      expect((await sign(world.preparer.agent, sheet.id, [override.stations[1]!.id])).status).toBe(200)
      await act(world.approver.agent, override.stations[1]!.id, sheet.id, [])
      expect((await instanceOf(sheet.id))[0]).toMatchObject({ chain_id: override.chainId, state: 'completed' })
      expect(await dayApproval(world)).toMatchObject({ approved: true, reason: 'approved' })

      await revokeManage(override.stations[0]!.roleId)
      expect(await isAttendanceChainValid(ownerPool(), override.chainId)).toBe(false)
      expect(await dayApproval(world)).toMatchObject({ approved: true, reason: 'approved' })
    })

    it('(b) an in-flight sheet stays in_chain, not no_chain, when its override becomes invalid', async () => {
      const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8811 })
      const override = await seedOverride(world, 8812)
      const sheet = world.sheets[0]!
      expect((await sign(world.preparer.agent, sheet.id, [override.stations[1]!.id])).status).toBe(200)
      expect(await dayApproval(world)).toMatchObject({ approved: false, reason: 'in_chain' })

      await revokeManage(override.stations[0]!.roleId)
      expect(await dayApproval(world)).toMatchObject({ approved: false, reason: 'in_chain' })
    })

    it('(c) an unsigned sheet is no_chain when its override becomes invalid', async () => {
      const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8821 })
      const override = await seedOverride(world, 8822)
      expect(await dayApproval(world)).toMatchObject({ reason: 'unsigned' })

      await revokeManage(override.stations[0]!.roleId)
      expect(await dayApproval(world)).toMatchObject({ approved: false, reason: 'no_chain' })
    })

    it('(d) a completed sheet stays approved after its override is ended onto a date with no chain', async () => {
      const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8831 })
      const override = await seedOverride(world, 8832)
      const sheet = world.sheets[0]!
      expect((await sign(world.preparer.agent, sheet.id, [override.stations[1]!.id])).status).toBe(200)
      await act(world.approver.agent, override.stations[1]!.id, sheet.id, [])

      const by = { actorId: world.preparer.userAccountId, actorRole: 'super_admin', realm: 'staff' as const, requestId: 's-8831', legalEntityId: world.org.legalEntityId }
      await ownerPool().query("UPDATE approval_chain SET valid_to = DATE '2026-08-31' WHERE id = $1", [world.chain.chainId])
      await createChainService().end(override.chainId, { valid_to: '2026-08-31' }, by)
      await expect(resolveFor(world)).rejects.toMatchObject({ code: 'ChainNotResolved', details: { reason: 'missing' } })

      expect(await dayApproval(world)).toMatchObject({ approved: true, reason: 'approved' })
    })
  })

  it('8 · the client-final readers and the portal follow a department override, in both directions', async () => {
    // (a) The client chain ends internally; the department override ends with a client_rep station.
    const external = await seedRoutingWorld(app, [SHEET_DATE], { n: 8721 })
    const repStation = await seedChainFixture({
      n: 8722,
      scopeKind: 'department',
      scopeRef: external.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })
    const rep = await seedClientRepActor(app, { n: 8723, clientId: external.org.clientId })
    const sheetA = external.sheets[0]!
    expect((await sign(external.preparer.agent, sheetA.id, [repStation.stations[1]!.id])).status).toBe(200)
    await act(rep.agent, repStation.stations[1]!.id, sheetA.id, [])
    const clientFinal = await withTransaction((tx) => isClientFinalAttendanceDay(tx, {
      legalEntityId: external.org.legalEntityId,
      departmentId: external.org.openDepartmentId,
      date: SHEET_DATE,
    }))
    expect(clientFinal).toBe(true)
    const portalA = await rep.agent.get('/api/portal/client/departments')
    expect(portalA.status, portalA.text).toBe(200)
    expect(portalA.body.rows.find((row: { id: string }) => row.id === external.org.openDepartmentId)).toMatchObject({ client_approval_enabled: true })

    // (b) The client chain ends with a client_rep station; the department override ends internally.
    const internal = await seedRoutingWorld(app, [SHEET_DATE], { n: 8731, clientFinal: true })
    const internalStation = await seedChainFixture({
      n: 8732,
      scopeKind: 'department',
      scopeRef: internal.org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    const headOfDepartment = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: internal.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.read'],
    })
    const sheetB = internal.sheets[0]!
    expect((await sign(internal.preparer.agent, sheetB.id, [internalStation.stations[1]!.id])).status).toBe(200)
    await act(headOfDepartment.agent, internalStation.stations[1]!.id, sheetB.id, [])
    const notClientFinal = await withTransaction((tx) => isClientFinalAttendanceDay(tx, {
      legalEntityId: internal.org.legalEntityId,
      departmentId: internal.org.openDepartmentId,
      date: SHEET_DATE,
    }))
    expect(notClientFinal).toBe(false)
    const repB = await seedClientRepActor(app, { n: 8733, clientId: internal.org.clientId })
    const portalB = await repB.agent.get('/api/portal/client/departments')
    expect(portalB.status, portalB.text).toBe(200)
    expect(portalB.body.rows.find((row: { id: string }) => row.id === internal.org.openDepartmentId)).toMatchObject({ client_approval_enabled: false })
  })
})
