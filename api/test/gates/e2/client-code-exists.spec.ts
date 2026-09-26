import { DOMAIN_ERROR_CODES, type ClientRow, type ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E2E-003 — A-1 posted a second client under an existing code and got the generic
 * «حدث خطأ غير متوقع في الخادم»: the `client_code_key` 23505 bubbled up as a 500. It is
 * now the 409 `ClientCodeExists` with `details.code`, the shape `SiteCodeExists` has
 * (`p1/site-create.spec.ts`), on both the create and the update route.
 */
function envelopeOf(response: { body: unknown }): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

async function clientCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM client')
  return Number(rows[0]?.count ?? '0')
}

describe('E2E-003 · a duplicate client code is a 409 ClientCodeExists, not a 500', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Seeded per TEST — `test/setup.ts` truncates in a `beforeEach`.
    org = await seedOrgFixture()
  })

  it('a. POST /clients with a code already on file → 409, the code named, nothing written', async () => {
    const { agent } = await app.asStaff()
    const before = await clientCount()

    const response = await agent.post('/api/clients').send({
      code: org.clientCode,
      name_ar: 'عميل مكرر الرمز',
      name_en: null,
      tags: [],
      status: 'active',
    })

    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ClientCodeExists)
    expect(envelope.details?.['code']).toBe(org.clientCode)
    expect(envelope.message_ar).toContain(org.clientCode)
    expect(await clientCount(), 'the failed write left no row behind').toBe(before)
  })

  it('b. an ARCHIVED client still holds its code', async () => {
    const { agent } = await app.asStaff()
    const archived = await agent.post(`/api/clients/${org.clientId}/archive`).send({})
    expect(archived.status, archived.text).toBe(201)

    const response = await agent.post('/api/clients').send({
      code: org.clientCode,
      name_ar: 'عميل برمز عميل مؤرشف',
      name_en: null,
      tags: [],
      status: 'active',
    })

    expect(response.status, response.text).toBe(409)
    expect(envelopeOf(response).code).toBe(DOMAIN_ERROR_CODES.ClientCodeExists)
  })

  it('c. PUT /clients/{id} onto another client\'s code → 409, the rename did not happen', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/clients').send({
      code: 'CST-E2E003-OTHER',
      name_ar: 'عميل آخر',
      name_en: null,
      tags: [],
      status: 'active',
    })
    expect(created.status, created.text).toBe(201)
    const otherId = (created.body as ClientRow).id

    const response = await agent.put(`/api/clients/${otherId}`).send({
      code: org.clientCode,
      name_ar: 'عميل آخر',
      name_en: null,
      tags: [],
      status: 'active',
    })

    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ClientCodeExists)
    expect(envelope.details?.['code']).toBe(org.clientCode)

    const reread = await agent.get(`/api/clients/${otherId}`)
    expect((reread.body as ClientRow).code).toBe('CST-E2E003-OTHER')
  })
})
