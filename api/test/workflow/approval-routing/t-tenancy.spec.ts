import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from './fixtures.js'

describe('T · daily-sheet approval routing tenancy', () => {
  let app: TestApp
  let second: SecondLegalEntity | undefined

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => {
    await app?.close()
    await second?.cleanup()
  })

  it('returns 404 on foreign by-id routes and scopes lists, panel, stats, and inbox to the caller entity', async () => {
    second = await seedSecondLegalEntity()
    const world = await seedRoutingWorld(app)
    const { agent: foreignActor } = await app.asStaffOf(second.id)
    const sheet = world.sheets[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_TENANCY' })
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    const { rows: before } = await ownerPool().query<{ actions: number; batches: number }>(
      `SELECT (SELECT count(*)::int FROM approval_action WHERE subject_kind = 'daily_sheet' AND subject_ref = $1) AS actions,
              (SELECT count(*)::int FROM approval_batch) AS batches`,
      [sheet.id],
    )

    const history = await foreignActor.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=20`)
    const approval = await foreignActor.get(`/api/daily-sheets/${sheet.id}/approval`)
    const act = await foreignActor.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    const reject = await foreignActor.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: world.final.id, reason_code_id: reasonCodeId, note: null,
    })
    const batch = await foreignActor.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-01',
      },
      filter: { exclude_flagged: true },
      expected_count: 1,
      reason: 'tenant probe',
      route: [],
    })
    const chainGet = await foreignActor.get(`/api/approval-chains/${world.chain.chainId}`)
    const fork = await foreignActor.put(`/api/approval-chains/${world.chain.chainId}`).send({
      valid_from: '2028-01-01',
      stations: world.chain.stations.map((station) => ({
        sequence: station.sequence,
        role_id: station.roleId,
        station_kind: station.stationKind,
        required: station.required,
        allows_dual: false,
        rotating: false,
        turnaround_sla_hours: 24,
        escalates_to_role_id: null,
      })),
    })
    const stationUpdate = await foreignActor.put(
      `/api/approval-chains/${world.chain.chainId}/stations/${world.final.id}`,
    ).send({
      role_id: world.final.roleId,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: 24,
      escalates_to_role_id: null,
    })
    for (const response of [history, approval, act, reject, batch, chainGet, fork, stationUpdate]) {
      expect(response.status, response.text).toBe(404)
    }

    const chains = await foreignActor.get('/api/approval-chains?page=1&limit=20')
    expect(chains.status, chains.text).toBe(200)
    expect(chains.body).toMatchObject({ rows: [], total_row_count: 0 })
    const coverage = await foreignActor.get('/api/approval-chains/coverage?ending_within_days=30')
    expect(coverage.status, coverage.text).toBe(200)
    expect(coverage.body.rows).toEqual([])
    const stats = await foreignActor.get('/api/approvals/stats')
    expect(stats.status, stats.text).toBe(200)
    expect(stats.body).toEqual({ stations: [], departments: [] })
    const inbox = await foreignActor.get('/api/approvals/inbox?page=1&limit=20')
    expect(inbox.status, inbox.text).toBe(200)
    expect(inbox.body).toMatchObject({ rows: [], total_row_count: 0 })

    const { rows: after } = await ownerPool().query<{ actions: number; batches: number }>(
      `SELECT (SELECT count(*)::int FROM approval_action WHERE subject_kind = 'daily_sheet' AND subject_ref = $1) AS actions,
              (SELECT count(*)::int FROM approval_batch) AS batches`,
      [sheet.id],
    )
    expect(after).toEqual(before)
  })

  it('returns 404 when an in-scope actor submits a real foreign department as the batch scope', async () => {
    second ??= await seedSecondLegalEntity()
    const world = await seedRoutingWorld(app)
    const clientId = fixtureId('TENCLIENT')
    const siteId = fixtureId('TENSITE')
    const departmentId = fixtureId('TENDEPT')
    await ownerPool().query(
      `INSERT INTO client (id, legal_entity_id, code, name_ar)
       VALUES ($1, $2, 'TENANCY-CLIENT', 'عميل الكيان الثاني')`,
      [clientId, second.id],
    )
    await ownerPool().query(
      `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar)
       VALUES ($1, $2, $3, 'TENANCY-SITE', 'موقع الكيان الثاني')`,
      [siteId, second.id, clientId],
    )
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on)
       VALUES ($1, $2, $3, 'TENANCY-DEPT', 'قسم الكيان الثاني', DATE '2026-01-01')`,
      [departmentId, second.id, siteId],
    )

    const before = await ownerPool().query('SELECT count(*)::int AS count FROM approval_batch')
    const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: departmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-01',
      },
      filter: { exclude_flagged: true },
      expected_count: 0,
      reason: 'foreign department probe',
      route: [],
    })
    expect(response.status, response.text).toBe(404)
    const after = await ownerPool().query('SELECT count(*)::int AS count FROM approval_batch')
    expect(after.rows).toEqual(before.rows)
  })

  it('returns 404 when resolving a department in another legal entity', async () => {
    second ??= await seedSecondLegalEntity()
    const clientId = fixtureId('RESCLIENT')
    const siteId = fixtureId('RESSITE')
    const departmentId = fixtureId('RESDEPT')
    await ownerPool().query(
      `INSERT INTO client (id, legal_entity_id, code, name_ar)
       VALUES ($1, $2, 'RESOLVE-CLIENT', 'عميل أجنبي')`,
      [clientId, second.id],
    )
    await ownerPool().query(
      `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar)
       VALUES ($1, $2, $3, 'RESOLVE-SITE', 'موقع أجنبي')`,
      [siteId, second.id, clientId],
    )
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on)
       VALUES ($1, $2, $3, 'RESOLVE-DEPT', 'قسم أجنبي', DATE '2026-01-01')`,
      [departmentId, second.id, siteId],
    )

    const { agent } = await app.asStaffWith(['workflow.approval_chain.read'])
    const response = await agent.get(
      `/api/approval-chains/resolve?department_id=${departmentId}&date=2026-09-01`,
    )
    expect(response.status, response.text).toBe(404)
  })
})
