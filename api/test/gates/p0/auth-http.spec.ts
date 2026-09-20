import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-0 gate §3.1 — you can actually log in.
 *
 * This spec exists because of a specific failure, and the failure is worth keeping
 * written down. `auth.spec.ts` proves AuthService authenticates correctly: realms,
 * argon2, dated grants, the lockout, all of it, 12 cases green. What it does not
 * touch is HTTP. The IAM lane built the service and left the route to the platform
 * lane; the platform lane scoped itself to the endpoints its own three specs
 * exercised, which test services directly. Each deferred to the other, both were
 * individually reasonable, 820 tests passed — and there was no
 * `POST /api/auth/login` in the application at all. The whole system was built and
 * nobody could get into it.
 *
 * It was found by starting the server and trying, which no test did.
 *
 * So these cases are deliberately shallow and deliberately over HTTP. They do not
 * re-test authentication; they test that authentication is REACHABLE, that a session
 * survives one request to the next as a cookie, and that logging out takes effect
 * on the row rather than when a token expires.
 */

const PASSWORD = 'correct-horse-battery-staple'

describe('phase-0 gate · the auth endpoints exist and carry a session', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('answers GET /api/auth/me with 401 for an anonymous caller, not 404', async () => {
    // 404 and 401 mean very different things to the client's AuthBoundary: one is
    // "you are not logged in, show the login screen" and the other is "this
    // application has no authentication". It rendered the login screen either way,
    // which is exactly why the missing route went unnoticed.
    const response = await app.anonymous().get('/api/auth/me')
    expect(response.status).toBe(401)
    expect(response.body.code).toBe('SessionInvalid')
  })

  it('logs in over HTTP, sets a signed session cookie, and answers /me with it', async () => {
    const { login } = await seedUser({
      realm: 'staff',
      password: PASSWORD,
      roles: [{ code: 'payroll_accountant', permissions: ['rules.rule_set.read'] }],
    })

    const agent = app.anonymous()
    const loggedIn = await agent
      .post('/api/auth/login')
      .send({ realm: 'staff', login, password: PASSWORD })
    expect(loggedIn.status).toBeLessThan(300)
    expect(loggedIn.body.user.login).toBe(login)
    expect(loggedIn.body.realm).toBe('staff')

    const cookies = loggedIn.headers['set-cookie'] as string[] | undefined
    expect(cookies?.join(';'), 'the session cookie must be HttpOnly').toMatch(/HttpOnly/i)

    // The same agent keeps the cookie, which is the whole point: a login that does
    // not carry into the next request is not a login.
    const me = await agent.get('/api/auth/me')
    expect(me.status).toBe(200)
    expect(me.body.realm).toBe('staff')
    expect(me.body.roles).toContain('payroll_accountant')
    expect(me.body.role_names_ar).toEqual(['payroll_accountant'])
    expect(me.body.permissions).toContain('rules.rule_set.read')
  })

  it('refuses a wrong password without saying which half was wrong', async () => {
    const { login } = await seedUser({ realm: 'staff', password: PASSWORD, login: 'wrong-pw-probe' })
    const response = await app
      .anonymous()
      .post('/api/auth/login')
      .send({ realm: 'staff', login, password: 'not-the-password' })
    expect(response.status).toBeGreaterThanOrEqual(400)
    // Distinguishing "no such account" from "wrong password" hands an attacker a
    // list of valid logins for free.
    expect(JSON.stringify(response.body)).not.toMatch(/password is|no such (user|account)/i)
  })

  it('rejects a malformed payload through the shared login schema', async () => {
    const response = await app.anonymous().post('/api/auth/login').send({ realm: 'martian' })
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
  })

  it('makes the cookie worthless the moment the session is revoked', async () => {
    const { login } = await seedUser({ realm: 'staff', password: PASSWORD, login: 'logout-probe' })
    const agent = app.anonymous()
    await agent.post('/api/auth/login').send({ realm: 'staff', login, password: PASSWORD })
    expect((await agent.get('/api/auth/me')).status).toBe(200)

    await agent.post('/api/auth/logout')

    // PD-3: the ROW is the truth. Logging out takes effect now, not when a token
    // happens to expire — which is the difference on the day somebody is offboarded.
    expect((await agent.get('/api/auth/me')).status).toBe(401)
  })

  it('lets an authenticated caller reach a real resource', async () => {
    // The end of the round trip: a session obtained over HTTP opens a route behind
    // the guard. Without this the previous cases only prove /auth talks to itself.
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/rule-sets')
    expect(response.status).toBe(200)
    expect(response.body).toHaveProperty('total_row_count')
  })
})
