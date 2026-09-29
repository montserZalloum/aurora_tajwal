import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedExternalRepOf } from '../../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/** BD-B06; pentest-scope §4.2. Authenticated portal reads need a session-bound
 * request budget in addition to PD-27's failed-login lockout. */
describe('external request throttle', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('limits one external session, gives retry guidance, and leaves another session independent', async () => {
    const previous = process.env.EXTERNAL_SESSION_RATE_LIMIT
    process.env.EXTERNAL_SESSION_RATE_LIMIT = '3'
    try {
      const org = await seedOrgFixture({ n: 912, clientCode: 'CST-RATE912' })
      const first = await seedExternalRepOf(app, { clientId: org.clientId, n: 912 })
      for (let n = 0; n < 3; n++) {
        const res = await first.agent.get('/api/portal/client/departments')
        expect(res.status, res.text).toBe(200)
      }
      const limited = await first.agent.get('/api/portal/client/departments')
      expect(limited.status, limited.text).toBe(429)
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
      expect(limited.body.message_ar).toMatch(/[؀-ۿ]/)

      const second = await seedExternalRepOf(app, { clientId: org.clientId, n: 913 })
      expect((await second.agent.get('/api/portal/client/departments')).status).toBe(200)
      const { agent: staff } = await app.asStaff()
      expect((await staff.get('/api/rule-sets')).status).toBe(200)
    } finally {
      if (previous === undefined) delete process.env.EXTERNAL_SESSION_RATE_LIMIT
      else process.env.EXTERNAL_SESSION_RATE_LIMIT = previous
    }
  })
})
