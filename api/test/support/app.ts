import { createHmac } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import supertest, { type Agent } from 'supertest'
import { ulid } from 'ulid'
import { AppModule } from '../../src/app.module.js'
import { configureApp } from '../../src/platform/http/bootstrap.js'
import { SESSION_COOKIE, sessionSecret } from '../../src/platform/http/session.guard.js'
import { PERMISSIONS } from '../authz/matrix.js'
import { seedSession, seedUser } from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'

/**
 * The HTTP harness the platform gate specs run against — declared here,
 * deliberately unimplemented, until P0-T10 builds `api/src/platform/http/*`.
 *
 * `idempotency.spec.ts`, `envelope.spec.ts` and `pagination-row-count.spec.ts`
 * describe conventions (CONVENTIONS.md §4) that only exist once a request has been
 * through the real interceptor chain. Standing up a hand-rolled Express app in the
 * specs would prove that the hand-rolled app behaves, which is not the property the
 * gate is about, and would let the tested wiring drift away from the wiring that
 * ships. So the specs call this, and it throws until the platform exists.
 *
 * What P0-T10 must make `createTestApp()` return:
 *
 *   - A Nest application built from `AppModule` with EVERY platform interceptor,
 *     filter and pipe installed exactly as `api/src/main.ts` installs them: the
 *     global `/api` prefix, request-id and trace-id propagation, the idempotency
 *     interceptor, the error-envelope exception filter, the validation pipe and the
 *     pagination/totals serialiser. Installing a subset here is how a convention
 *     stays green in the gate and absent in production.
 *   - An initialised app (`await nest.init()`) that holds no port: supertest binds
 *     to `nest.getHttpServer()` directly.
 *   - Agents that carry a real session cookie. Every convention under test lives
 *     behind the auth guard, and a 401 arriving in the middle of an idempotency
 *     assertion tells nobody anything useful.
 *
 * The app must talk to the same `tajwal_test` database `api/test/setup.ts` migrates
 * and truncates, so a spec can seed through `ownerPool()` and read the result back
 * over HTTP.
 */
export type TestApp = {
  /** The initialised application, for the occasional assertion about wiring itself. */
  readonly nest: INestApplication

  /**
   * An agent with no session. Used to prove that a failure raised BEFORE the handler
   * — an unauthenticated request, a route that does not exist — still comes back in
   * the one error envelope rather than in whatever shape the framework defaults to.
   */
  anonymous(): Agent

  /**
   * Seeds a staff-realm account holding every permission in the P0 catalogue and an
   * unrestricted legal-entity data scope, opens a session for it, and returns an
   * agent carrying the session cookie together with the account id.
   *
   * Fully permitted on purpose: these three specs are about the platform, not about
   * authorisation — `api/test/authz/matrix.spec.ts` owns that — and a 403 must never
   * be able to masquerade as a platform failure. Called twice it returns two
   * DIFFERENT accounts, which is what the idempotency actor-scoping test needs.
   */
  asStaff(options?: { login?: string }): Promise<{ agent: Agent; userAccountId: string }>

  /**
   * An agent for an account the spec seeded itself (through `seedUser`, say). A
   * session row is opened for the account directly; the password path is not
   * exercised, because that is `auth.spec.ts`'s subject and not this one's.
   */
  as(userAccountId: string): Promise<Agent>

  /** Shuts the application down. Safe to call on a half-built app. */
  close(): Promise<void>
}

/** `cookie-signature`'s algorithm (`val + '.' + hmac-sha256(val).base64`, unpadded), replicated
 * directly with `node:crypto` rather than imported: `cookie-signature` is a transitive dependency
 * of `cookie-parser` and pnpm's strict node_modules does not promise it is resolvable from here. */
function signSessionCookie(sessionId: string): string {
  const signature = createHmac('sha256', sessionSecret()).update(sessionId).digest('base64').replace(/=+$/, '')
  return `s:${sessionId}.${signature}`
}

const AGENT_VERBS = ['get', 'post', 'put', 'patch', 'delete'] as const

/**
 * Forces the signed session cookie onto every request the agent makes.
 * supertest's own cookie jar only ever learns a cookie from a `Set-Cookie`
 * response, and there is no login round trip here — the session row is
 * seeded directly (`seedSession`) and its cookie forged to match, which is
 * sound exactly because PD-3 makes the ROW the truth: a signature-valid cookie
 * naming a row that exists is indistinguishable from one a real login issued.
 */
function withSessionCookie(agent: Agent, sessionId: string): Agent {
  const cookie = `${SESSION_COOKIE}=${signSessionCookie(sessionId)}`
  for (const verb of AGENT_VERBS) {
    const original = agent[verb].bind(agent)
    agent[verb] = (url: string) => original(url).set('Cookie', cookie)
  }
  return agent
}

/** Every `asStaff()` call needs a fresh, unique login (`user_account` is UNIQUE (realm, login)). */
let staffSequence = 0

async function defaultLegalEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('no default legal_entity row — has migration 0003 run?')
  return id
}

/** The role every `asStaff()` account holds — see the doc comment above: fully permitted, on purpose. */
const FULL_ACCESS_ROLE = 'p0_t10_full_access'

export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  const nest = moduleRef.createNestApplication()
  // The SAME chain api/src/main.ts installs (api/src/platform/http/bootstrap.ts)
  // — the guard, the interceptor and the filter are wired via AppModule's own
  // APP_GUARD/APP_INTERCEPTOR/APP_FILTER providers, so both callers get them
  // from the same module graph without repeating the registration here.
  configureApp(nest)
  await nest.init()
  const server = nest.getHttpServer()

  async function as(userAccountId: string): Promise<Agent> {
    const sessionId = await seedSession(userAccountId, { realm: 'staff' })
    return withSessionCookie(supertest.agent(server), sessionId)
  }

  return {
    nest,

    anonymous(): Agent {
      return supertest.agent(server)
    },

    async asStaff(options?: { login?: string }): Promise<{ agent: Agent; userAccountId: string }> {
      staffSequence += 1
      const login = options?.login ?? `p0-t10-staff-${staffSequence}-${ulid()}`
      const legalEntityId = await defaultLegalEntityId()
      const { id } = await seedUser({
        // seedUser() defaults `id` to the SAME fixed fixtureId('USER', 1) when
        // none is given — fine for a single-account spec, but asStaff() must
        // hand back a fresh account on every call (its own doc comment: called
        // twice, two DIFFERENT accounts), so a unique id is required here.
        id: ulid(),
        login,
        realm: 'staff',
        roles: [{ code: FULL_ACCESS_ROLE, permissions: [...PERMISSIONS] }],
        scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
      })
      return { agent: await as(id), userAccountId: id }
    },

    as,

    async close(): Promise<void> {
      try {
        await nest.close()
      } catch {
        // Safe to call on a half-built app: nothing was ever listening.
      }
    },
  }
}
