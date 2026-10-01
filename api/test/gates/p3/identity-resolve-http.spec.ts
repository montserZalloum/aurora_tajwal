import { resolveResultSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('identity resolve HTTP contract (phase-3 spec §4)', () => {
  let app: TestApp
  let agent: Awaited<ReturnType<TestApp['asStaffWith']>>['agent']
  let siteId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture()
    siteId = org.siteId
    ;({ agent } = await app.asStaffWith(['identity.resolve.run']))
  })

  it('returns HTTP 200 and a contracts-parsed resolver result', async () => {
    const response = await agent.post('/api/identity/resolve').send({
      device_serial: 'RESOLVE-HTTP-DEVICE',
      site_id: siteId,
      raw_badge: 'NO-SUCH-BADGE',
      punched_at: '2026-09-01T06:00:00.000Z',
    })

    expect(response.status, response.text).toBe(200)
    expect(resolveResultSchema.safeParse(response.body).success).toBe(true)
    expect(response.body).toEqual({ status: 'unknown_badge' })
  })

  it('returns 422 for a body that fails the resolve request schema', async () => {
    const response = await agent.post('/api/identity/resolve').send({
      device_serial: '',
      site_id: siteId,
      raw_badge: 'BAD-BODY',
      punched_at: 'not-an-instant',
    })

    expect(response.status, response.text).toBe(422)
    expect(response.body).toMatchObject({ code: 'ValidationFailed' })
  })
})
