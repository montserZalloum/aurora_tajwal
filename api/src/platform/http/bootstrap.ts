import cookieParser from 'cookie-parser'
import type { INestApplication } from '@nestjs/common'
import { requestContext } from './http-request.js'
import { sessionSecret } from './session.guard.js'

/**
 * The platform chain, installed identically by `api/src/main.ts` and by the
 * test harness (`api/test/support/app.ts`).
 *
 * CONVENTIONS §4 is a promise about every request, not about the ones a gate
 * spec happens to exercise. Wiring the prefix, the signed-cookie parser and the
 * request/trace-id middleware in two hand-written places is how they drift —
 * one file gets a fix the other does not, and the gate stays green while
 * production quietly stops matching it. So both callers share this function
 * instead of repeating its three lines.
 *
 * What is deliberately NOT here: the guard, the exception filter and the
 * idempotency interceptor. Those are registered as `APP_GUARD` / `APP_FILTER` /
 * `APP_INTERCEPTOR` providers on `AppModule` itself, so both `NestFactory.create`
 * and `Test.createTestingModule({ imports: [AppModule] })` pick them up from the
 * SAME module graph without either caller having to remember to `app.use*()`
 * them by hand.
 */
export function configureApp(app: INestApplication): void {
  // CONVENTIONS.md §4: everything lives under /api.
  app.setGlobalPrefix('api')
  // PD-3: the session cookie is signed; SESSION_SECRET defaults so dev and the
  // test harness can talk, never because a deployment may skip the variable.
  app.use(cookieParser(sessionSecret()))
  // spec §7 / CONVENTIONS §4: request-id honoured from the client, trace-id
  // always minted server-side. Installed before routing so every response —
  // including one that never reaches a handler — carries both headers.
  app.use(requestContext)
}
