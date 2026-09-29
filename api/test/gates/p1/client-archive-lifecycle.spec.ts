import type { ClientRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * `POST /clients/{id}/archive` and `/unarchive`, and `GET /clients?include_archived=` —
 * A-1's archive button, the toggle that shows what it archived, and its way back.
 *
 * INV-10 cuts both ways. The archive half was on the wire and on the screen, but A-1 never
 * sent `include_archived` — an archived client vanished from the only screen that could
 * have shown it — and no route brought one back. This file pins the three: the row
 * stays, the default list drops it, `?include_archived=true` keeps it, `unarchive` brings
 * it back, and the audit trail tells the two moves apart (`archive` out, `activate` back
 * — the same pair `job-title-archive-lifecycle.spec.ts` pins for titles).
 */
async function auditActionsFor(entityId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ action: string }>(
    'SELECT action FROM audit_event WHERE entity_id = $1 ORDER BY at, id',
    [entityId],
  )
  return rows.map((row) => row.action)
}

describe('P1 gate · clients archive and unarchive over HTTP (INV-10)', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Seeded per TEST, never in `beforeAll` — `test/setup.ts` truncates in a `beforeEach`.
    org = await seedOrgFixture()
  })

  it('a. archive sets archived_at, keeps the row, and drops it from the DEFAULT list only', async () => {
    const { agent } = await app.asStaff()

    const archived = await agent.post(`/api/clients/${org.clientId}/archive`).send({})
    expect(archived.status, archived.text).toBe(201)
    const row = archived.body as ClientRow
    expect(row.id).toBe(org.clientId)
    expect(row.archived_at, 'archived is a timestamp, not an absence').not.toBeNull()
    expect(row.code, 'and the row still says everything it said before').toBe(org.clientCode)

    const byDefault = await agent.get('/api/clients')
    expect((byDefault.body.rows as ClientRow[]).map((r) => r.id), 'an archived client leaves the default list').not.toContain(org.clientId)

    const widened = await agent.get('/api/clients?include_archived=true')
    const kept = (widened.body.rows as ClientRow[]).find((r) => r.id === org.clientId)
    expect(kept, 'and stays reachable when asked for').toBeDefined()
    expect(kept?.archived_at).not.toBeNull()

    const direct = await agent.get(`/api/clients/${org.clientId}`)
    expect(direct.status, 'GET by id never hides an archived row — history still resolves it').toBe(200)
  })

  it('b. unarchive clears archived_at and the row is back on the default list', async () => {
    const { agent } = await app.asStaff()
    await agent.post(`/api/clients/${org.clientId}/archive`).send({})

    const restored = await agent.post(`/api/clients/${org.clientId}/unarchive`).send({})
    expect(restored.status, restored.text).toBe(201)
    expect((restored.body as ClientRow).archived_at).toBeNull()

    const byDefault = await agent.get('/api/clients')
    expect((byDefault.body.rows as ClientRow[]).map((r) => r.id)).toContain(org.clientId)
  })

  it('c. the trail tells the two moves apart: archive out, activate back', async () => {
    const { agent } = await app.asStaff()
    await agent.post(`/api/clients/${org.clientId}/archive`).send({})
    await agent.post(`/api/clients/${org.clientId}/unarchive`).send({})

    expect(await auditActionsFor(org.clientId)).toEqual(['archive', 'activate'])
  })

  it('d. an unknown client is a 404 on both routes, not a 500', async () => {
    const { agent } = await app.asStaff()
    const missing = '01JNOSUCHCLIENT0000000000'
    expect((await agent.post(`/api/clients/${missing}/archive`).send({})).status).toBe(404)
    expect((await agent.post(`/api/clients/${missing}/unarchive`).send({})).status).toBe(404)
  })

  it('e. both directions sit under org.client.archive — the authority that may archive may restore', async () => {
    const readOnly = await app.asStaffWith(['org.client.read'])
    expect((await readOnly.agent.post(`/api/clients/${org.clientId}/archive`).send({})).status).toBe(403)
    expect((await readOnly.agent.post(`/api/clients/${org.clientId}/unarchive`).send({})).status).toBe(403)

    const archiver = await app.asStaffWith(['org.client.read', 'org.client.archive'])
    expect((await archiver.agent.post(`/api/clients/${org.clientId}/archive`).send({})).status).toBe(201)
    expect((await archiver.agent.post(`/api/clients/${org.clientId}/unarchive`).send({})).status).toBe(201)
  })

  it('BD-B16: entity B creates its own client and cannot list or get entity A clients', async () => {
    const second = await seedSecondLegalEntity()
    const { agent } = await app.asStaffOf(second.id)
    const created = await agent.post('/api/clients').send({
      code: 'BD-B16-B', name_ar: 'عميل الشركة الثانية', name_en: null, tags: [], status: 'active',
    })
    expect(created.status, created.text).toBe(201)
    expect((created.body as ClientRow).legal_entity_id).toBe(second.id)

    const listed = await agent.get('/api/clients')
    expect(listed.status, listed.text).toBe(200)
    expect((listed.body.rows as ClientRow[]).map((row) => row.id)).toContain(created.body.id)
    expect((listed.body.rows as ClientRow[]).map((row) => row.id)).not.toContain(org.clientId)
    expect((await agent.get(`/api/clients/${org.clientId}`)).status).toBe(404)
  })

  it('BD-B16 delta: a site-only grant still reads its own entity org rows', async () => {
    const siteReader = await seedUser({
      login: 'bd-b16-site-reader',
      roles: [{ code: 'bd_b16_site_reader', permissions: ['org.client.read', 'org.site.read'] }],
      scopes: [{ kind: 'site', ref: org.siteId }],
    })
    const agent = await app.as(siteReader.id)

    const clients = await agent.get('/api/clients')
    expect(clients.status, clients.text).toBe(200)
    expect((clients.body.rows as ClientRow[]).map((row) => row.id)).toContain(org.clientId)

    const sites = await agent.get('/api/sites')
    expect(sites.status, sites.text).toBe(200)
    expect((sites.body.rows as Array<{ id: string }>).map((row) => row.id)).toContain(org.siteId)
    expect((await agent.get(`/api/clients/${org.clientId}`)).status).toBe(200)

    const second = await seedSecondLegalEntity()
    const { agent: otherEntity } = await app.asStaffOf(second.id)
    expect((await otherEntity.get(`/api/clients/${org.clientId}`)).status).toBe(404)
  })
})
