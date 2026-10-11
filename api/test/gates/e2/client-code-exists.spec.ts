import { DOMAIN_ERROR_CODES, type ErrorEnvelope, type ClientRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

function envelopeOf(response: { body: unknown }): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

async function clientCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM client')
  return Number(rows[0]?.count ?? '0')
}

describe('client Arabic-name uniqueness', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app.close() })
  beforeEach(async () => { org = await seedOrgFixture() })

  it('creates without a code and refuses a duplicate live name with a precise 409', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/clients').send({
      name_ar: 'عميل بلا رمز', name_en: null, tags: [], status: 'active',
    })
    expect(created.status, created.text).toBe(201)
    expect((created.body as ClientRow).name_ar).toBe('عميل بلا رمز')

    const before = await clientCount()
    const response = await agent.post('/api/clients').send({
      name_ar: ' عميل بلا رمز ', name_en: null, tags: [], status: 'active',
    })
    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ClientNameExists)
    expect(envelope.details?.['name']).toBe(' عميل بلا رمز ')
    expect(envelope.message_ar).toContain('عميل بلا رمز')
    expect(await clientCount()).toBe(before)
  })

  it('allows name reuse after archive and handles unarchive into a reused name', async () => {
    const { agent } = await app.asStaff()
    const archive = await agent.post(`/api/clients/${org.clientId}/archive`).send({})
    expect(archive.status, archive.text).toBe(201)
    const recreated = await agent.post('/api/clients').send({
      name_ar: 'عميل 01', name_en: null, tags: [], status: 'active',
    })
    expect(recreated.status, recreated.text).toBe(201)

    const response = await agent.post(`/api/clients/${org.clientId}/unarchive`).send({})
    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ClientNameExists)
    expect(envelope.message_ar).toContain('عميل 01')
  })

  it('refuses renaming onto another live client name', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/clients').send({
      name_ar: 'عميل آخر', name_en: null, tags: [], status: 'active',
    })
    expect(created.status, created.text).toBe(201)
    const otherId = (created.body as ClientRow).id
    const response = await agent.put(`/api/clients/${otherId}`).send({
      name_ar: 'عميل 01', name_en: null, tags: [], status: 'active',
    })
    expect(response.status, response.text).toBe(409)
    expect(envelopeOf(response).code).toBe(DOMAIN_ERROR_CODES.ClientNameExists)
    expect((await agent.get(`/api/clients/${otherId}`)).body.name_ar).toBe('عميل آخر')
  })
})
