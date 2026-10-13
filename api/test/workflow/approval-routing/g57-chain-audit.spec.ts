import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createChainService } from '../../../src/surfaces/workflow/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('G-57 · chain creation and control changes are attributable', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  async function setup() {
    const org = await seedOrgFixture()
    await seedStationActor(app, { roleCode: 'site_supervisor', scopes: [], permissions: ['attendance.attendance_record.manage'] })
    const chain = await seedChainFixture({
      scopeKind: 'client', scopeRef: org.clientId, clientApprovalEnabled: true,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
        { sequence: 3, stationKind: 'hr', roleCode: 'hr' },
        { sequence: 4, stationKind: 'payroll_intake', roleCode: 'payroll_accountant' },
      ],
    })
    const admin = await seedStationActor(app, { roleCode: 'hr', scopes: [], permissions: ['workflow.approval_chain.update'] })
    const before = await createChainService().get(chain.chainId)
    const stations = before.stations.map((s) => ({
      source_station_id: s.id, sequence: s.sequence, role_id: s.role_id,
      station_kind: s.station_kind, required: s.required,
      allows_dual: s.allows_dual, rotating: s.rotating,
      turnaround_sla_hours: s.turnaround_sla_hours, escalates_to_role_id: s.escalates_to_role_id,
    }))
    const by = { actorId: admin.userAccountId, actorRole: 'hr', realm: 'staff' as const, requestId: 'g57-chain-audit', legalEntityId: org.legalEntityId }
    return { org, chain, admin, before, stations, by }
  }

  async function events(chainId: string) {
    return (await ownerPool().query(
      "SELECT * FROM audit_event WHERE entity_type = 'approval_chain' AND entity_id = $1", [chainId],
    )).rows
  }

  for (const change of ['add', 'remove', 'reorder', 'required', 'role', 'kind', 'date'] as const) {
    it(`fork ${change}: exactly one audit row with ordered snapshots, actor, effective date and reason`, async () => {
      const world = await setup()
      let stations = world.stations.map((s) => ({ ...s, source_station_id: s.source_station_id as string | undefined }))
      if (change === 'add') stations.splice(2, 0, { ...stations[2]!, source_station_id: undefined })
      if (change === 'remove') stations.splice(1, 1)
      if (change === 'reorder') [stations[1], stations[2]] = [stations[2]!, stations[1]!]
      if (change === 'required') stations[1]!.required = false
      if (change === 'role') stations[2]!.role_id = stations[3]!.role_id
      if (change === 'kind') stations[2]!.station_kind = 'custom'
      stations = stations.map((s, index) => ({ ...s, sequence: index + 1 }))
      const input = { valid_from: '2026-11-01', stations, reason: '  تعديل ضوابط اعتماد العميل  ' }
      const forked = await createChainService().fork(world.chain.chainId, input, world.by)
      const rows = await events(forked.id)
      expect(rows).toHaveLength(1)
      expect(forked.created_by).toBe(world.admin.userAccountId)
      expect(rows[0]).toMatchObject({
        actor_id: world.admin.userAccountId, actor_role: 'hr', realm: 'staff',
        legal_entity_id: world.org.legalEntityId, reason: input.reason.trim(), reason_code_id: null,
        before: { id: world.before.id, scope_kind: 'client', scope_ref: world.org.clientId, valid_to: null, stations: world.before.stations },
        after: { id: forked.id, predecessor_chain_id: world.before.id, valid_from: input.valid_from, stations: forked.stations },
      })
      const diff = rows[0]!.after.station_diff
      expect(diff.added).toHaveLength(change === 'add' ? 1 : 0)
      expect(diff.removed).toHaveLength(change === 'remove' ? 1 : 0)
      expect(diff.changed).toHaveLength(['required', 'role', 'kind'].includes(change) ? 1 : 0)
      expect(diff.reordered).toHaveLength(change === 'reorder' ? 2 : 0)
      if (change === 'add') expect(diff.added[0].id).toBe(forked.stations[2]!.id)
      if (change === 'remove') expect(diff.removed[0]).toMatchObject({ station_kind: 'client_rep', role_id: world.stations[1]!.role_id, required: true })
      if (change === 'required') expect(diff.changed[0]).toMatchObject({ before: { station_kind: 'client_rep', required: true }, after: { station_kind: 'client_rep', required: false }, fields: ['required'] })
      const old = await createChainService().get(world.chain.chainId)
      expect(old.valid_to).toBe(input.valid_from)
      expect(old.stations).toEqual(world.before.stations)
    })
  }

  it('HTTP creation is audited without a discretionary reason, and sets created_by', async () => {
    const world = await setup()
    const response = await world.admin.agent.post('/api/approval-chains').send({
      scope_kind: 'department', scope_ref: world.org.openDepartmentId,
      name_ar: 'سلسلة القسم', valid_from: '2026-11-01',
      stations: world.stations.map(({ source_station_id: _source, ...station }) => station),
    })
    expect(response.status, response.text).toBe(201)
    expect(response.body.created_by).toBe(world.admin.userAccountId)
    const rows = await events(response.body.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'create', actor_id: world.admin.userAccountId, before: null, reason: 'إنشاء سلسلة اعتماد', after: { scope_kind: 'department', scope_ref: world.org.openDepartmentId, valid_from: '2026-11-01', stations: response.body.stations } })
    expect(rows[0]!.after.station_diff.added).toHaveLength(4)
  })

  it('HTTP fork preserves the entered reason and rejects missing/blank/short reasons with 422 and no writes', async () => {
    const world = await setup()
    const stations = world.stations.slice(0, 1).concat(world.stations.slice(2)).map((s, i) => ({ ...s, sequence: i + 1 }))
    for (const reason of [undefined, '', '   ', ' x ']) {
      const response = await world.admin.agent.put(`/api/approval-chains/${world.chain.chainId}`).send({ valid_from: '2026-11-01', stations: stations.map(({ source_station_id: _source, ...s }) => s), ...(reason === undefined ? {} : { reason }) })
      expect(response.status, response.text).toBe(422)
      expect(response.body.details.fields).toContainEqual(expect.objectContaining({ path: 'reason' }))
      expect((await createChainService().get(world.chain.chainId)).valid_to).toBeNull()
      expect(await events(world.chain.chainId)).toHaveLength(0)
    }
    const response = await world.admin.agent.put(`/api/approval-chains/${world.chain.chainId}`).send({ valid_from: '2026-11-01', stations, reason: '  انتهاء دور ممثل العميل  ' })
    expect(response.status, response.text).toBe(200)
    expect((await events(response.body.id))[0]?.reason).toBe('انتهاء دور ممثل العميل')
  })

  it('a direct service call also refuses a missing reason', async () => {
    const world = await setup()
    await expect(createChainService().fork(world.chain.chainId, { valid_from: '2026-11-01', stations: world.stations } as never, world.by)).rejects.toMatchObject({ status: 422 })
    expect((await createChainService().get(world.chain.chainId)).valid_to).toBeNull()
  })

  it('non-admin create/fork remain forbidden with no chain audit rows', async () => {
    const world = await setup()
    const viewer = await seedStationActor(app, { roleCode: 'site_supervisor', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }] })
    const fork = await viewer.agent.put(`/api/approval-chains/${world.chain.chainId}`).send({ valid_from: '2026-11-01', stations: world.stations, reason: 'تعديل غير مصرح' })
    expect(fork.status, fork.text).toBe(403)
    const create = await viewer.agent.post('/api/approval-chains').send({ scope_kind: 'department', scope_ref: world.org.openDepartmentId, name_ar: 'سلسلة', valid_from: '2026-11-01', stations: world.stations.map(({ source_station_id: _source, ...s }) => s) })
    expect(create.status, create.text).toBe(403)
    expect(await events(world.chain.chainId)).toHaveLength(0)
  })

  it('an audit failure rolls the entire fork back', async () => {
    const world = await setup()
    const input = { valid_from: '2026-11-01', stations: world.stations, reason: 'تعديل تجريبي' }
    await expect(createChainService().fork(world.chain.chainId, input, { ...world.by, ip: 'invalid-inet' })).rejects.toThrow()
    expect((await createChainService().get(world.chain.chainId)).valid_to).toBeNull()
    expect((await ownerPool().query('SELECT id FROM approval_chain WHERE scope_ref = $1', [world.org.clientId])).rows).toHaveLength(1)
  })

  it('legacy payloads without predecessor ids still identify removed client approval', async () => {
    const world = await setup()
    const stations = world.stations.filter((s) => s.station_kind !== 'client_rep').map(({ source_station_id: _source, ...s }, i) => ({ ...s, sequence: i + 1 }))
    const response = await world.admin.agent.put(`/api/approval-chains/${world.chain.chainId}`).send({ valid_from: '2026-11-01', stations, reason: 'انتهاء دور ممثل العميل' })
    expect(response.status, response.text).toBe(200)
    const diff = (await events(response.body.id))[0]!.after.station_diff
    expect(diff.removed).toHaveLength(1)
    expect(diff.removed[0]).toMatchObject({ station_kind: 'client_rep', required: true })
    expect(diff.reordered).toEqual([])
  })

  it('refuses foreign/duplicate predecessor station identities before writing', async () => {
    const world = await setup()
    for (const source of ['not-a-predecessor-station', world.stations[0]!.source_station_id]) {
      const stations = world.stations.map((s, i) => ({ ...s, ...(i === 1 ? { source_station_id: source } : {}) }))
      const response = await world.admin.agent.put(`/api/approval-chains/${world.chain.chainId}`).send({ valid_from: '2026-11-01', stations, reason: 'تعديل محطات الاعتماد' })
      expect(response.status, response.text).toBe(422)
      expect(response.body.details.fields).toContainEqual(expect.objectContaining({ path: 'stations.1.source_station_id' }))
      expect((await createChainService().get(world.chain.chainId)).valid_to).toBeNull()
    }
  })

  it('an audit failure rolls a brand-new chain back too', async () => {
    const world = await setup()
    await expect(createChainService().create({ scope_kind: 'department', scope_ref: world.org.openDepartmentId, name_ar: 'سلسلة تجريبية', valid_from: '2026-11-01', stations: world.stations }, { ...world.by, ip: 'invalid-inet' })).rejects.toThrow()
    expect((await ownerPool().query('SELECT id FROM approval_chain WHERE scope_ref = $1', [world.org.openDepartmentId])).rows).toEqual([])
  })
})
