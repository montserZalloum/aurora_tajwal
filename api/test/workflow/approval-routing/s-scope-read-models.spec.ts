import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  approvalChainTreeResponseSchema,
  approvalChainsResponseSchema,
  approvalChainWithStationsSchema,
  chainCoverageResponseSchema,
  dailySheetApprovalResponseSchema,
} from '@tajwal/contracts'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedChainFixture, type SeedChainStationOption } from '../../fixtures/p6/chains.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { today } from '../../../src/platform/time.js'
import { seedRoutingWorld } from './fixtures.js'

// PD-720 §5 read models: coverage per department, the inheritance tree, the governed-department
// warnings, the preview over a draft's departments, the client filter on the list, and the chain a
// daily-sheet read names (pinned for a live instance, effective for an open sheet without one).

const SHEET_DATE = '2026-09-01'

const VALID_STATIONS: SeedChainStationOption[] = [
  { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
  { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
]

/** `hr` holds no attendance.attendance_record.manage, so it cannot be the preparer (§6.3). */
const INVALID_STATIONS: SeedChainStationOption[] = [
  { sequence: 1, stationKind: 'preparer', roleCode: 'hr' },
  { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
]

const CLIENT_REP_STATIONS: SeedChainStationOption[] = [
  { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
  { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
]

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

async function column(sql: string, params: unknown[]): Promise<string> {
  const { rows } = await ownerPool().query<Record<string, string>>(sql, params)
  const value = Object.values(rows[0] ?? {})[0]
  if (typeof value !== 'string') throw new Error(`no value for ${sql}`)
  return value
}

async function readerOf(app: TestApp, legalEntityId: string) {
  return seedStationActor(app, {
    roleCode: 'hr',
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    permissions: ['workflow.approval_chain.read'],
  })
}

/** One more open department under an existing site of the org; its chain, if any, is seeded by the test. */
async function addDepartment(org: OrgFixture, siteId: string, n: number): Promise<string> {
  const departmentId = `DEPT-X-${n}`
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, closed_on, created_by)
     VALUES ($1, $2, $3, $4, $5, '2026-01-01', NULL, 'fixture')`,
    [departmentId, org.legalEntityId, siteId, `DEP-X-${n}`, `قسم ${n}`],
  )
  return departmentId
}

async function roleOf(code: string): Promise<string> {
  return column('SELECT id FROM role WHERE code = $1', [code])
}

/** The X-series helpers: a signature, the final station's approval, and a correction that retires a chain. */
async function sign(world: World, route: string[]) {
  return world.preparer.agent.post(`/api/daily-sheets/${world.sheets[0]!.id}/sign`).send({ signed_by: null, note: null, route })
}

async function approveFinal(world: World) {
  return world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
    subject_kind: 'daily_sheet', subject_ref: world.sheets[0]!.id, decision: 'approve', route: [],
  })
}

async function correct(world: World) {
  const { rows } = await ownerPool().query<{ version: number }>('SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id])
  return world.approver.agent.post(`/api/attendance/${world.records[0]!.id}/adjustments`).send({
    kind: 'approved_reduction',
    to_seconds: { seconds: 25_200 },
    reason_code_id: await seedReasonCode({ domain: 'attendance_correction', code: 'P4_APPROVAL_CHANGE' }),
    note: 'خصم متفق عليه',
    override_id: null,
    expected_version: rows[0]!.version,
  })
}

type World = Awaited<ReturnType<typeof seedRoutingWorld>>

/** A second site under the same client, with one open department (its own chain, if any, is seeded by the test). */
async function addSecondSite(org: OrgFixture, n: number): Promise<{ siteId: string; departmentId: string }> {
  const siteId = `STE-S2-${n}`
  const departmentId = `DEPT-S2-${n}`
  await ownerPool().query(
    `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'fixture')`,
    [siteId, org.legalEntityId, org.clientId, `STE-S2-${n}`, `موقع ثان ${n}`, `Second site ${n}`],
  )
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, closed_on, created_by)
     VALUES ($1, $2, $3, $4, $5, '2026-01-01', NULL, 'fixture')`,
    [departmentId, org.legalEntityId, siteId, `DEP-S2-${n}`, `قسم ثان ${n}`],
  )
  return { siteId, departmentId }
}

describe('S · scope read models (PD-720 §5)', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('coverage names each department whose day has no usable chain, and skips one that falls back to a valid chain', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9001 })
    const reader = await readerOf(app, world.org.legalEntityId)
    const missingOrg = await seedOrgFixture({ n: 9002 })
    const invalid = await seedChainFixture({
      n: 9003, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: INVALID_STATIONS,
    })
    const endingOrg = await seedOrgFixture({ n: 9004 })
    const endingDate = addDays(today(), 10)
    await seedChainFixture({
      n: 9005, scopeKind: 'client', scopeRef: endingOrg.clientId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', validTo: endingDate, stations: VALID_STATIONS,
    })
    const fallbackOrg = await seedOrgFixture({ n: 9006 })
    await seedChainFixture({
      n: 9007, scopeKind: 'client', scopeRef: fallbackOrg.clientId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })
    await seedChainFixture({
      n: 9008, scopeKind: 'department', scopeRef: fallbackOrg.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', validTo: endingDate, stations: VALID_STATIONS,
    })

    const response = await reader.agent.get('/api/approval-chains/coverage?ending_within_days=30')
    expect(response.status, response.text).toBe(200)
    const rows = chainCoverageResponseSchema.parse(response.body).rows
    const forDepartment = (departmentId: string) => rows.filter((row) => row.department_id === departmentId)

    expect(forDepartment(missingOrg.openDepartmentId)).toEqual([expect.objectContaining({
      reason: 'missing', client_id: missingOrg.clientId, chain_id: null, chain_scope_kind: null, valid_to: null,
    })])
    expect(forDepartment(world.org.openDepartmentId)).toEqual([expect.objectContaining({
      reason: 'invalid', chain_id: invalid.chainId, chain_scope_kind: 'department',
    })])
    expect(forDepartment(endingOrg.openDepartmentId)).toEqual([expect.objectContaining({
      reason: 'ending_soon', chain_scope_kind: 'client', valid_to: endingDate,
    })])
    // Its override ends onto the valid client chain, so the department is not ending soon.
    expect(forDepartment(fallbackOrg.openDepartmentId)).toEqual([])
    // Closed departments are not active, whatever their chain state.
    expect(forDepartment(world.org.closedDepartmentId)).toEqual([])
    expect(forDepartment(missingOrg.closedDepartmentId)).toEqual([])
  })

  it('shows each level\'s own chain, each department\'s source and what it replaces, an invalid override, and none', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9011 })
    const reader = await readerOf(app, world.org.legalEntityId)
    const siteChain = await seedChainFixture({
      n: 9012, scopeKind: 'site', scopeRef: world.org.siteId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })
    const second = await addSecondSite(world.org, 9013)
    const invalid = await seedChainFixture({
      n: 9014, scopeKind: 'department', scopeRef: second.departmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: INVALID_STATIONS,
    })
    // A department under the first site with its own chain: it replaces the site's chain.
    const ownDepartmentId = await addDepartment(world.org, world.org.siteId, 9016)
    const ownChain = await seedChainFixture({
      n: 9017, scopeKind: 'department', scopeRef: ownDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })

    const response = await reader.agent.get(`/api/approval-chains/tree?client_id=${world.org.clientId}`)
    expect(response.status, response.text).toBe(200)
    const tree = approvalChainTreeResponseSchema.parse(response.body)
    expect(tree.client.chain).toMatchObject({ id: world.chain.chainId, scope_kind: 'client' })

    const firstSite = tree.sites.find((site) => site.id === world.org.siteId)!
    expect(firstSite.own_chain).toMatchObject({ id: siteChain.chainId, scope_kind: 'site' })
    // The site has its own chain and the client has one: the site replaces the client's.
    expect(firstSite.overrides).toBe('client')
    expect(firstSite.departments.map((department) => department.id)).not.toContain(world.org.closedDepartmentId)
    // An inheriting department replaces nothing, whatever its site's chain is.
    expect(firstSite.departments.find((department) => department.id === world.org.openDepartmentId)).toEqual(
      expect.objectContaining({
        own_chain: null,
        effective: expect.objectContaining({ source: 'site', valid: true, chain: expect.objectContaining({ id: siteChain.chainId }) }),
        overrides: null,
      }),
    )
    expect(firstSite.departments.find((department) => department.id === ownDepartmentId)).toEqual(expect.objectContaining({
      own_chain: expect.objectContaining({ id: ownChain.chainId }),
      effective: expect.objectContaining({ source: 'department', valid: true }),
      overrides: 'site',
    }))

    const secondSite = tree.sites.find((site) => site.id === second.siteId)!
    expect(secondSite.own_chain).toBeNull()
    expect(secondSite.overrides).toBeNull()
    expect(secondSite.departments).toEqual([expect.objectContaining({
      id: second.departmentId,
      own_chain: expect.objectContaining({ id: invalid.chainId, scope_kind: 'department' }),
      effective: { chain: expect.objectContaining({ id: invalid.chainId }), source: 'department', valid: false },
      overrides: 'client',
    })])

    // A client whose chain is missing everywhere: its department resolves to nothing.
    const bare = await seedOrgFixture({ n: 9015 })
    const bareTree = approvalChainTreeResponseSchema.parse(
      (await reader.agent.get(`/api/approval-chains/tree?client_id=${bare.clientId}`)).body,
    )
    expect(bareTree.client.chain).toBeNull()
    expect(bareTree.sites[0]?.overrides).toBeNull()
    expect(bareTree.sites[0]?.departments).toEqual([expect.objectContaining({
      id: bare.openDepartmentId,
      effective: { chain: null, source: 'none', valid: false },
      overrides: null,
    })])

    const foreign = await reader.agent.get('/api/approval-chains/tree?client_id=01CLIENT000000000000NOTHERE')
    expect(foreign.status).toBe(404)
  })

  it('a client chain whose only department is overridden governs nothing and warns about nothing; the override governs that department', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9021 })
    const reader = await readerOf(app, world.org.legalEntityId)
    // One person holds both required roles on the department, so the chain carries the warning.
    await seedUser({
      roles: [{ code: 'site_supervisor', permissions: [] }, { code: 'department_head', permissions: [] }],
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })

    const before = approvalChainWithStationsSchema.parse((await reader.agent.get(`/api/approval-chains/${world.chain.chainId}`)).body)
    expect(before.governed_department_count).toBe(1)
    expect(before.warnings).toEqual(['single_person_chain'])

    const override = await seedChainFixture({
      n: 9022, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })

    const clientChain = approvalChainWithStationsSchema.parse((await reader.agent.get(`/api/approval-chains/${world.chain.chainId}`)).body)
    expect(clientChain.governed_department_count).toBe(0)
    expect(clientChain.warnings).toEqual([])
    expect(clientChain.unstaffed_client_station_ids).toEqual([])

    const departmentChain = approvalChainWithStationsSchema.parse((await reader.agent.get(`/api/approval-chains/${override.chainId}`)).body)
    expect(departmentChain.governed_department_count).toBe(1)
    expect(departmentChain.warnings).toEqual(['single_person_chain'])
  })

  it('a department override\'s unstaffed client_rep station is computed for that department only', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9031 })
    const reader = await readerOf(app, world.org.legalEntityId)
    const override = await seedChainFixture({
      n: 9032, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: CLIENT_REP_STATIONS,
    })
    const clientRepStation = override.stations.find((station) => station.stationKind === 'client_rep')!

    const departmentChain = approvalChainWithStationsSchema.parse((await reader.agent.get(`/api/approval-chains/${override.chainId}`)).body)
    expect(departmentChain.governed_department_count).toBe(1)
    expect(departmentChain.unstaffed_client_station_ids).toEqual([clientRepStation.id])

    // The client chain governs no department now, so it has nothing to be unstaffed over.
    const clientChain = approvalChainWithStationsSchema.parse((await reader.agent.get(`/api/approval-chains/${world.chain.chainId}`)).body)
    expect(clientChain.unstaffed_client_station_ids).toEqual([])
  })

  it('a preview over a site draft leaves out the departments that already have their own chain', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9041 })
    const reader = await readerOf(app, world.org.legalEntityId)
    await seedUser({
      roles: [{ code: 'site_supervisor', permissions: [] }, { code: 'department_head', permissions: [] }],
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    const roleOf = (code: string) => column('SELECT id FROM role WHERE code = $1', [code])
    const draft = {
      scope_kind: 'site',
      scope_ref: world.org.siteId,
      stations: [
        { role_id: await roleOf('site_supervisor'), station_kind: 'preparer', required: true },
        { role_id: await roleOf('department_head'), station_kind: 'custom', required: true },
      ],
    }

    // The open department still follows the client chain, which is less specific than the site draft.
    const before = await reader.agent.post('/api/approval-chains/preview').send(draft)
    expect(before.status, before.text).toBe(201)
    expect(before.body).toEqual({ warnings: ['single_person_chain'] })

    await seedChainFixture({
      n: 9042, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })
    const after = await reader.agent.post('/api/approval-chains/preview').send(draft)
    expect(after.status, after.text).toBe(201)
    expect(after.body).toEqual({ warnings: [] })
  })

  it('a preview over a site draft counts a department that has no chain at all', async () => {
    const bare = await seedOrgFixture({ n: 9091 })
    const reader = await readerOf(app, bare.legalEntityId)
    await seedUser({
      roles: [{ code: 'site_supervisor', permissions: [] }, { code: 'department_head', permissions: [] }],
      scopes: [{ kind: 'department', ref: bare.openDepartmentId }],
    })
    const response = await reader.agent.post('/api/approval-chains/preview').send({
      scope_kind: 'site',
      scope_ref: bare.siteId,
      stations: [
        { role_id: await roleOf('site_supervisor'), station_kind: 'preparer', required: true },
        { role_id: await roleOf('department_head'), station_kind: 'custom', required: true },
      ],
    })
    expect(response.status, response.text).toBe(201)
    expect(response.body).toEqual({ warnings: ['single_person_chain'] })
  })

  it('the list filter by client returns the chains at all three levels with scope names, and each level\'s governed count', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9051 })
    const reader = await readerOf(app, world.org.legalEntityId)
    const site = await seedChainFixture({
      n: 9052, scopeKind: 'site', scopeRef: world.org.siteId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })
    const department = await seedChainFixture({
      n: 9053, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })

    const response = await reader.agent.get(`/api/approval-chains?client_id=${world.org.clientId}&page=1&limit=50`)
    expect(response.status, response.text).toBe(200)
    const rows = approvalChainsResponseSchema.parse(response.body).rows
    expect(rows.map((row) => row.id)).toEqual([world.chain.chainId, site.chainId, department.chainId])
    expect(rows.map((row) => row.scope_kind)).toEqual(['client', 'site', 'department'])

    const clientName = await column('SELECT name_ar FROM client WHERE id = $1', [world.org.clientId])
    const siteName = await column('SELECT name_ar FROM site WHERE id = $1', [world.org.siteId])
    const departmentName = await column('SELECT name_ar FROM department WHERE id = $1', [world.org.openDepartmentId])
    expect(rows[0]).toMatchObject({ scope_name_ar: clientName, client_id: world.org.clientId, client_name_ar: clientName, site_id: null, site_name_ar: null, governed_department_count: 0 })
    expect(rows[1]).toMatchObject({ scope_name_ar: siteName, client_name_ar: clientName, site_id: world.org.siteId, site_name_ar: siteName, governed_department_count: 0 })
    expect(rows[2]).toMatchObject({ scope_name_ar: departmentName, client_name_ar: clientName, site_id: world.org.siteId, site_name_ar: siteName, governed_department_count: 1 })

    const other = await seedOrgFixture({ n: 9054 })
    const otherRows = approvalChainsResponseSchema.parse(
      (await reader.agent.get(`/api/approval-chains?client_id=${other.clientId}`)).body,
    ).rows
    expect(otherRows).toEqual([])
  })

  it('the daily-sheet read names the effective chain of an open sheet, reports an invalid one as invalid, and keeps a pinned chain after an override', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9061 })
    const sheetId = world.sheets[0]!.id
    const read = async () => dailySheetApprovalResponseSchema.parse(
      (await world.preparer.agent.get(`/api/daily-sheets/${sheetId}/approval`)).body,
    )

    const effective = await read()
    expect(effective).toMatchObject({
      state: 'unsigned',
      chain_status: 'available',
      chain_id: world.chain.chainId,
      chain_scope_kind: 'client',
      chain_name_ar: await column('SELECT name_ar FROM approval_chain WHERE id = $1', [world.chain.chainId]),
      chain_scope_name_ar: await column('SELECT name_ar FROM client WHERE id = $1', [world.org.clientId]),
    })

    const invalid = await seedChainFixture({
      n: 9062, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: INVALID_STATIONS,
    })
    const refused = await read()
    expect(refused).toMatchObject({
      state: 'no_chain',
      chain_status: 'invalid',
      chain_id: invalid.chainId,
      chain_scope_kind: 'department',
      chain_scope_name_ar: await column('SELECT name_ar FROM department WHERE id = $1', [world.org.openDepartmentId]),
    })
    expect(refused.chain_stations).toEqual([])

    // A second world signs under the client chain; an override created afterwards must not move the instance.
    const pinned = await seedRoutingWorld(app, [SHEET_DATE], { n: 9071 })
    const signed = await pinned.preparer.agent.post(`/api/daily-sheets/${pinned.sheets[0]!.id}/sign`).send({
      signed_by: null, note: null, route: [pinned.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
    await seedChainFixture({
      n: 9072, scopeKind: 'department', scopeRef: pinned.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })
    const afterOverride = dailySheetApprovalResponseSchema.parse(
      (await pinned.preparer.agent.get(`/api/daily-sheets/${pinned.sheets[0]!.id}/approval`)).body,
    )
    expect(afterOverride).toMatchObject({
      chain_status: 'available',
      chain_id: pinned.chain.chainId,
      chain_scope_kind: 'client',
    })
    expect(afterOverride.instance_id).not.toBeNull()
  })

  it('a completed sheet reopened with no chain reads as no_chain, then as unsigned under a valid department chain', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 9101 })
    const sheetId = world.sheets[0]!.id
    expect((await sign(world, [world.final.id])).status).toBe(200)
    expect((await approveFinal(world)).status).toBe(200)
    // Retire the only chain, then correct a worker: the F-11 path supersedes the completed instance.
    await ownerPool().query("UPDATE approval_chain SET valid_to = '2026-08-31'::date WHERE id = $1", [world.chain.chainId])
    const corrected = await correct(world)
    expect(corrected.status, corrected.text).toBe(200)
    const { rows: instances } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheetId],
    )
    expect(instances).toEqual([{ state: 'superseded' }])

    const read = async () => dailySheetApprovalResponseSchema.parse(
      (await world.preparer.agent.get(`/api/daily-sheets/${sheetId}/approval`)).body,
    )
    const reopened = await read()
    expect(reopened).toMatchObject({
      state: 'no_chain',
      chain_status: 'missing',
      chain_id: null,
      chain_scope_kind: null,
      chain_name_ar: null,
      chain_scope_name_ar: null,
      chain_stations: [],
    })

    const department = await seedChainFixture({
      n: 9102, scopeKind: 'department', scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false, validFrom: '2026-01-01', stations: VALID_STATIONS,
    })
    const restored = await read()
    expect(restored).toMatchObject({
      state: 'unsigned',
      chain_status: 'available',
      chain_id: department.chainId,
      chain_scope_kind: 'department',
      chain_name_ar: await column('SELECT name_ar FROM approval_chain WHERE id = $1', [department.chainId]),
      chain_scope_name_ar: await column('SELECT name_ar FROM department WHERE id = $1', [world.org.openDepartmentId]),
    })
  })
})
