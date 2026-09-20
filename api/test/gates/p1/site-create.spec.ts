import { DOMAIN_ERROR_CODES, type ErrorEnvelope, type SiteRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `POST /sites` and `PUT /sites/{id}` over HTTP — zero coverage until now.
 *
 * `POST /sites` (`kernel/org/site.controller.ts`, `@RequirePermission('org.site.create')`,
 * body validated by `createSiteSchema`) is about to be wired into the admin UI for the
 * first time. Before this file, a duplicate `site.code` — UNIQUE across every client
 * (`0101_org.sql:108`, constraint `site_code_key`) — hit the raw Postgres `23505` and fell
 * through `ErrorEnvelopeFilter` as a generic 500 `InternalServerError`: the one failure a
 * site engineer will actually cause (typing a code the customer already uses elsewhere)
 * looked, to the UI, exactly like the server being broken.
 *
 * `site.service.ts`'s `PgSiteService.create`/`update` now map SQLSTATE 23505 on
 * `site_code_key` to `DOMAIN_ERROR_CODES.SiteCodeExists` (409, `details.code` = the code) —
 * the same shape `device/registry.ts`'s `DeviceSerialExists` uses for its own UNIQUE
 * column. This file is the gate for that mapping, plus the ordinary create/validate/deny
 * paths `POST /sites` had never been exercised at either.
 */

/** Every `agent.post`/`agent.put` failure in this file is read through this — the envelope
 *  CONVENTIONS §4 promises for every failure, whatever raised it. */
function envelopeOf(response: { body: unknown; text: string }): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

/** `site` rows are gone between tests (`setup.ts` truncates in `beforeEach`), so a count
 *  taken right before and right after a refused write is exactly "did anything land". */
async function siteCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM site')
  return Number(rows[0]?.count ?? '0')
}

describe('P1 gate · POST /sites, PUT /sites/{id} (org.site.create / org.site.update)', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Seeded per TEST, never in `beforeAll` — `test/setup.ts` truncates in a `beforeEach`
    // (org-crud-dated.spec.ts's own note applies here too). `seedOrgFixture()` already
    // carries a client and a site of its own (`org.clientId`, `org.siteId`/`org.siteCode`),
    // which is what the duplicate-code cases below collide with.
    org = await seedOrgFixture()
  })

  it('a. a session holding org.site.create creates a site with the minimal body → 2xx, the contract defaults land, and GET /sites?client= finds it', async () => {
    const { agent } = await app.asStaff()
    const code = 'STE-A2-MIN'

    const response = await agent.post('/api/sites').send({
      client_id: org.clientId,
      code,
      name_ar: 'موقع الاختبار الأدنى',
    })

    expect(response.status, response.text).toBeGreaterThanOrEqual(200)
    expect(response.status, response.text).toBeLessThan(300)

    const row = response.body as SiteRow
    expect(row.id, 'a minted id').toBeTruthy()
    expect(row.client_id).toBe(org.clientId)
    expect(row.code).toBe(code)
    // The contract default (`createSiteSchema`'s `timezone` field) — no timezone was sent.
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
    const ids = (list.body.rows as SiteRow[]).map((r) => r.id)
    expect(ids, 'the new site is under its client').toContain(row.id)
  })

  it('b. a full body is echoed back exactly as sent (geo_label, geo_lat, geo_lng, name_en)', async () => {
    const { agent } = await app.asStaff()
    const body = {
      client_id: org.clientId,
      code: 'STE-A2-FULL',
      name_ar: 'موقع كامل البيانات',
      name_en: 'Fully Described Site',
      geo_label: 'الرشادية — الطفيلة',
      geo_lat: '31.953900',
      geo_lng: '35.910600',
    }

    const response = await agent.post('/api/sites').send(body)

    expect(response.status, response.text).toBeGreaterThanOrEqual(200)
    expect(response.status, response.text).toBeLessThan(300)
    const row = response.body as SiteRow
    expect(row.client_id).toBe(body.client_id)
    expect(row.code).toBe(body.code)
    expect(row.name_ar).toBe(body.name_ar)
    expect(row.name_en).toBe(body.name_en)
    expect(row.geo_label).toBe(body.geo_label)
    expect(row.geo_lat).toBe(body.geo_lat)
    expect(row.geo_lng).toBe(body.geo_lng)
  })

  it('c. site_manager (org.site.read + org.department.create, not org.site.create) is refused 403 PermissionDenied', async () => {
    // authz/matrix.ts:845-856: site_manager holds org.site.read (A) and org.department.create
    // (A) but org.site.create is D — the same account shape a real site_manager has, minus
    // exactly the one code this endpoint gates on.
    const { agent } = await app.asStaffWith(['org.site.read', 'org.department.create'])

    const response = await agent.post('/api/sites').send({
      client_id: org.clientId,
      code: 'STE-A2-DENIED',
      name_ar: 'موقع ممنوع',
    })

    expect(response.status, response.text).toBe(403)
    expect(envelopeOf(response).code, response.text).toBe('PermissionDenied')
  })

  describe('d. 422 ValidationFailed on shape', () => {
    it('a code with a space is refused on the `code` field', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.post('/api/sites').send({
        client_id: org.clientId,
        code: 'STE A2',
        name_ar: 'موقع غير صالح',
      })

      expect(response.status, response.text).toBe(422)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(((envelope.details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path)).toContain('code')
    })

    it('a code with Arabic letters is refused on the `code` field', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.post('/api/sites').send({
        client_id: org.clientId,
        code: 'موقع-١',
        name_ar: 'موقع غير صالح',
      })

      expect(response.status, response.text).toBe(422)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(((envelope.details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path)).toContain('code')
    })

    it('geo_lat without geo_lng is refused on `geo_lng` (refineGeoPair)', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.post('/api/sites').send({
        client_id: org.clientId,
        code: 'STE-A2-GEO',
        name_ar: 'موقع بإحداثيات ناقصة',
        geo_lat: '31.953900',
      })

      expect(response.status, response.text).toBe(422)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(((envelope.details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path)).toContain('geo_lng')
    })

    it('a missing name_ar is refused on the `name_ar` field', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.post('/api/sites').send({
        client_id: org.clientId,
        code: 'STE-A2-NONAME',
      })

      expect(response.status, response.text).toBe(422)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(((envelope.details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path)).toContain('name_ar')
    })
  })

  describe('e. a duplicate code → 409 SiteCodeExists, nothing written', () => {
    it('the same code as an existing site, posted for a DIFFERENT client', async () => {
      const other = await seedOrgFixture({ n: 2 })
      const { agent } = await app.asStaff()
      const before = await siteCount()

      const response = await agent.post('/api/sites').send({
        client_id: other.clientId,
        code: org.siteCode,
        name_ar: 'موقع مكرر الرمز',
      })

      expect(response.status, response.text).toBe(409)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.SiteCodeExists)
      expect(envelope.details?.['code']).toBe(org.siteCode)
      expect(envelope.message_ar, 'a non-empty Arabic message').toBeTruthy()
      expect(await siteCount(), 'the failed write left no row behind').toBe(before)
    })

    it('the same code as an existing site, posted for the SAME client', async () => {
      const { agent } = await app.asStaff()
      const before = await siteCount()

      const response = await agent.post('/api/sites').send({
        client_id: org.clientId,
        code: org.siteCode,
        name_ar: 'موقع مكرر الرمز أيضاً',
      })

      expect(response.status, response.text).toBe(409)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.SiteCodeExists)
      expect(envelope.details?.['code']).toBe(org.siteCode)
      expect(envelope.message_ar).toBeTruthy()
      expect(await siteCount(), 'the failed write left no row behind').toBe(before)
    })
  })

  it('f. PUT /sites/{id} renaming a site onto another site\'s code → 409 SiteCodeExists', async () => {
    const { agent } = await app.asStaff()

    const created = await agent.post('/api/sites').send({
      client_id: org.clientId,
      code: 'STE-A2-RENAME-TARGET',
      name_ar: 'الموقع المراد إعادة تسميته',
    })
    expect(created.status, created.text).toBeGreaterThanOrEqual(200)
    expect(created.status, created.text).toBeLessThan(300)
    const targetId = (created.body as SiteRow).id

    // org.siteId/org.siteCode is the other site already on file — the collision target.
    const response = await agent.put(`/api/sites/${targetId}`).send({
      client_id: org.clientId,
      code: org.siteCode,
      name_ar: 'الموقع المراد إعادة تسميته',
    })

    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.SiteCodeExists)
    expect(envelope.details?.['code']).toBe(org.siteCode)

    // The rename did not happen — the target site still carries its own code.
    const reread = await agent.get(`/api/sites/${targetId}`)
    expect(reread.status, reread.text).toBe(200)
    expect((reread.body as SiteRow).code).toBe('STE-A2-RENAME-TARGET')
  })
})
