import { DOMAIN_ERROR_CODES, type ErrorEnvelope, type SiteRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

function envelopeOf(response: { body: unknown; text: string }): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

async function siteCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM site')
  return Number(rows[0]?.count ?? '0')
}

describe('P1 gate · site create and name uniqueness', () => {
  let app: TestApp
  let org: OrgFixture
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app.close() })
  beforeEach(async () => { org = await seedOrgFixture() })

  it('creates a site without a code and returns the configured defaults', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.post('/api/sites').send({ client_id: org.clientId, name_ar: 'موقع بلا رمز' })
    expect(response.status, response.text).toBe(201)
    const row = response.body as SiteRow
    expect(row.id, 'a minted id').toBeTruthy()
    expect(row.client_id).toBe(org.clientId)
    expect(row.name_ar).toBe('موقع بلا رمز')
    expect(row.timezone).toBe('Asia/Amman')
    expect(row.name_en).toBeNull()
    expect(row.geo_label).toBeNull()
    expect(row.geo_lat).toBeNull()
    expect(row.geo_lng).toBeNull()
    expect(row.profile_id).toBeNull()
    expect(row.tone).toBeNull()
    expect(row.archived_at).toBeNull()

    const list = await agent.get(`/api/sites?client=${org.clientId}`)
    expect(list.status, list.text).toBe(200)
    expect((list.body.rows as SiteRow[]).map((site) => site.id)).toContain(row.id)
  })

  it('persists the supplied English name and geographic details', async () => {
    const { agent } = await app.asStaff()
    const body = {
      client_id: org.clientId,
      name_ar: 'موقع كامل البيانات',
      name_en: 'Fully Described Site',
      geo_label: 'الرشادية — الطفيلة',
      geo_lat: '31.953900',
      geo_lng: '35.910600',
    }
    const response = await agent.post('/api/sites').send(body)
    expect(response.status, response.text).toBe(201)
    const row = response.body as SiteRow
    expect(row.client_id).toBe(body.client_id)
    expect(row.name_ar).toBe(body.name_ar)
    expect(row.name_en).toBe(body.name_en)
    expect(row.geo_label).toBe(body.geo_label)
    expect(row.geo_lat).toBe(body.geo_lat)
    expect(row.geo_lng).toBe(body.geo_lng)
  })

  it('refuses a duplicate live name within one client with a precise 409', async () => {
    const { agent } = await app.asStaff()
    const before = await siteCount()
    const response = await agent.post('/api/sites').send({
      client_id: org.clientId, name_ar: ` ${'موقع 01'} `,
    })
    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.SiteNameExists)
    expect(envelope.details?.['name']).toBe(' موقع 01 ')
    expect(envelope.message_ar).toContain('موقع 01')
    expect(await siteCount()).toBe(before)
  })

  it('allows the same name for a different client', async () => {
    const other = await seedOrgFixture({ n: 2 })
    const { agent } = await app.asStaff()
    const response = await agent.post('/api/sites').send({
      client_id: other.clientId, name_ar: 'موقع 01',
    })
    expect(response.status, response.text).toBe(201)
  })

  it('still validates paired coordinates and requires the Arabic name', async () => {
    const { agent } = await app.asStaff()
    const missingLng = await agent.post('/api/sites').send({
      client_id: org.clientId, name_ar: 'موقع بإحداثيات ناقصة', geo_lat: '31.953900',
    })
    expect(missingLng.status, missingLng.text).toBe(422)
    expect(((envelopeOf(missingLng).details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path)).toContain('geo_lng')

    const missingName = await agent.post('/api/sites').send({ client_id: org.clientId })
    expect(missingName.status, missingName.text).toBe(422)
    expect(((envelopeOf(missingName).details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path)).toContain('name_ar')
  })

  it('requires org.site.create permission', async () => {
    const { agent } = await app.asStaffWith(['org.site.read', 'org.department.create'])
    const response = await agent.post('/api/sites').send({ client_id: org.clientId, name_ar: 'موقع ممنوع' })
    expect(response.status, response.text).toBe(403)
    expect(envelopeOf(response).code).toBe('PermissionDenied')
  })

  it('does not rename a site onto another live site name', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/sites').send({
      client_id: org.clientId, name_ar: 'الموقع المراد إعادة تسميته',
    })
    expect(created.status, created.text).toBe(201)
    const targetId = (created.body as SiteRow).id

    const response = await agent.put(`/api/sites/${targetId}`).send({
      client_id: org.clientId, name_ar: 'موقع 01',
    })
    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.SiteNameExists)
    expect(envelope.message_ar).toContain('موقع 01')

    const reread = await agent.get(`/api/sites/${targetId}`)
    expect(reread.status, reread.text).toBe(200)
    expect((reread.body as SiteRow).name_ar).toBe('الموقع المراد إعادة تسميته')
  })
})
