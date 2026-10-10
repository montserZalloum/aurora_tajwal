import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('R6 · shift types use names and site rows cannot shadow catalogue names', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  it('creates without a code and refuses a site name already used by the catalogue', async () => {
    const { agent } = await app.asStaff()
    const name = 'وردية اختبار L4'
    const catalogue = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: null,
      window_start: '06:00',
      window_end: '18:00',
      handover_moment: '12:00',
    })
    expect(catalogue.status, catalogue.text).toBe(201)
    expect(catalogue.body.name_ar).toBe(name)
    expect(catalogue.body).not.toHaveProperty('code')
    expect(catalogue.body.window_start).toMatch(/^06:00/)
    expect(catalogue.body.window_end).toMatch(/^18:00/)

    const shadow = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: org.siteId,
      window_start: '07:00',
      window_end: '15:00',
      handover_moment: null,
    })
    expect(shadow.status, shadow.text).toBe(409)
    expect(shadow.body.message_ar).toContain(name)
    expect(shadow.body.message_ar).toContain('الشفت')
  })

  it('refuses a catalogue name added after a site row already owns that live name', async () => {
    const { agent } = await app.asStaff()
    const name = 'وردية موقع تسبق الدليل L4'
    const siteShift = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: org.siteId,
      window_start: '06:00',
      window_end: '14:00',
      handover_moment: null,
    })
    expect(siteShift.status, siteShift.text).toBe(201)

    const catalogue = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: null,
      window_start: '07:00',
      window_end: '15:00',
      handover_moment: null,
    })
    expect(catalogue.status, catalogue.text).toBe(409)
    expect(catalogue.body.message_ar).toContain(name)
    expect(catalogue.body.message_ar).toContain('الشفت')
  })

  it('refuses to unretire a shift type into a live catalogue name clash', async () => {
    const { agent } = await app.asStaff()
    const name = 'وردية إعادة للخدمة L4'
    const siteShift = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: org.siteId,
      window_start: '06:00',
      window_end: '14:00',
      handover_moment: null,
    })
    expect(siteShift.status, siteShift.text).toBe(201)
    const retired = await agent.post(`/api/shift-types/${siteShift.body.id}/retire`)
    expect(retired.status, retired.text).toBe(201)

    const catalogue = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: null,
      window_start: '07:00',
      window_end: '15:00',
      handover_moment: null,
    })
    expect(catalogue.status, catalogue.text).toBe(201)

    const restored = await agent.post(`/api/shift-types/${siteShift.body.id}/unretire`)
    expect(restored.status, restored.text).toBe(409)
    expect(restored.body.message_ar).toContain(name)
    expect(restored.body.message_ar).toContain('الشفت')
  })

  it('allows two different sites to use the same live name', async () => {
    const { agent } = await app.asStaff()
    const secondSite = await seedOrgFixture({ n: 2, legalEntityId: org.legalEntityId })
    const name = 'وردية مستقلة لكل موقع L4'
    const first = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: org.siteId,
      window_start: '06:00',
      window_end: '14:00',
      handover_moment: null,
    })
    const second = await agent.post('/api/shift-types').send({
      name_ar: name,
      name_en: null,
      site_id: secondSite.siteId,
      window_start: '07:00',
      window_end: '15:00',
      handover_moment: null,
    })
    expect(first.status, first.text).toBe(201)
    expect(second.status, second.text).toBe(201)
  })
})
