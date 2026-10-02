import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedClientRepActor, seedDelegationFixture, seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

describe('gates/p6 · unrelated delegation invariants survive sheet routing', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('keeps create_own, scoped validation, and start/end notifications on the delegation endpoints', async () => {
    const org = await seedOrgFixture({ n: 8810 })
    const foreignOrg = await seedOrgFixture({ n: 8811 })
    const delegator = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
      permissions: ['iam.delegation.read', 'iam.delegation.revoke'],
    })
    const delegate = await seedStationActor(app, {
      roleCode: 'site_manager',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const payload = {
      from_user_id: delegator.userAccountId,
      to_user_id: delegate.userAccountId,
      scope_ref: org.openDepartmentId,
      station_id: null,
      from_date: '2026-10-01',
      to_date: '2026-10-31',
      reason: 'تغطية إجازة المشرف',
    }

    const unheld = await delegator.agent.post('/api/delegations').send({
      ...payload,
      scope_ref: foreignOrg.openDepartmentId,
    })
    expect(unheld.status, unheld.text).toBe(422)
    expect(unheld.body.code).toBe('ValidationFailed')
    expect(unheld.body.details.fields).toContainEqual(expect.objectContaining({
      path: 'scope_ref',
      code: 'not_held',
    }))

    const created = await delegator.agent.post('/api/delegations').send(payload)
    expect(created.status, created.text).toBe(201)
    expect(created.body).toMatchObject({
      from_user_id: delegator.userAccountId,
      to_user_id: delegate.userAccountId,
      scope_ref: org.openDepartmentId,
    })
    const { rows: started } = await ownerPool().query<{ recipient_user_id: string; kind: string }>(
      `SELECT recipient_user_id, kind FROM notification
        WHERE entity_type = 'delegation' AND entity_id = $1 ORDER BY recipient_user_id`,
      [created.body.id],
    )
    expect(started).toEqual([
      { recipient_user_id: delegator.userAccountId, kind: 'delegation_started' },
      { recipient_user_id: delegate.userAccountId, kind: 'delegation_started' },
    ])

    const revoked = await delegator.agent.post(`/api/delegations/${created.body.id}/revoke`).send({
      reason: 'انتهت الحاجة إلى التغطية',
    })
    expect(revoked.status, revoked.text).toBe(201)
    const { rows: ended } = await ownerPool().query<{ recipient_user_id: string; kind: string }>(
      `SELECT recipient_user_id, kind FROM notification
        WHERE entity_type = 'delegation' AND entity_id = $1 AND kind = 'delegation_ended'
        ORDER BY recipient_user_id`,
      [created.body.id],
    )
    expect(ended).toEqual([
      { recipient_user_id: delegator.userAccountId, kind: 'delegation_ended' },
      { recipient_user_id: delegate.userAccountId, kind: 'delegation_ended' },
    ])
  })

  it('returns the established 422 DelegationCrossesRealm field error', async () => {
    const org = await seedOrgFixture({ n: 8812 })
    const administrator = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
      permissions: ['iam.delegation.create'],
    })
    const external = await seedClientRepActor(app, { clientId: org.clientId })
    const response = await administrator.agent.post('/api/delegations').send({
      from_user_id: administrator.userAccountId,
      to_user_id: external.userAccountId,
      scope_ref: org.openDepartmentId,
      station_id: null,
      from_date: '2026-10-01',
      to_date: '2026-10-31',
      reason: 'اختبار منع عبور النطاق',
    })
    expect(response.status, response.text).toBe(422)
    expect(response.body.code).toBe('DelegationCrossesRealm')
    expect(response.body.details.fields).toContainEqual(expect.objectContaining({
      path: 'to_user_id',
      code: 'realm_mismatch',
    }))
  })

  it('retains the database overlap exclusion for one delegator and station', async () => {
    const org = await seedOrgFixture({ n: 8813 })
    const delegator = await seedStationActor(app, {
      roleCode: 'site_supervisor', scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const delegate = await seedStationActor(app, {
      roleCode: 'site_manager', scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const overlap = {
      from: delegator.userAccountId,
      to: delegate.userAccountId,
      scopeRef: org.openDepartmentId,
      stationId: null,
      fromDate: '2026-10-01',
      toDate: '2026-10-31',
      createdBy: delegator.userAccountId,
    }
    await seedDelegationFixture({ ...overlap, n: 8813 })
    await expect(seedDelegationFixture({
      ...overlap,
      n: 8814,
      fromDate: '2026-10-15',
      toDate: '2026-11-15',
    })).rejects.toMatchObject({ code: '23P01', constraint: 'delegation_no_overlap' })
  })

  it('preserves DelegationOutOfScope 403 when a delegation names another station', async () => {
    const world = await seedRoutingWorld(app)
    const delegator = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    const delegate = await seedStationActor(app, {
      roleCode: 'site_manager',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const delegation = await seedDelegationFixture({
      n: 8815,
      from: delegator.userAccountId,
      to: delegate.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: world.origin.id,
      fromDate: '2026-01-01',
      toDate: '2026-12-31',
    })
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const response = await delegate.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(delegation.id).toBeTruthy()
    expect(response.status).toBe(403)
    expect(response.body.code).toBe('DelegationOutOfScope')
  })
})
