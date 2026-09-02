import type { INestApplication } from '@nestjs/common'
import type { Agent } from 'supertest'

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

export async function createTestApp(): Promise<TestApp> {
  throw new Error('createTestApp() is implemented by P0-T10')
}
