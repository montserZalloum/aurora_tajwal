import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  type CustomDecorator,
  SetMetadata,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import {
  buildScopeContext,
  SessionInvalid,
  type ScopeContext,
} from '../../kernel/iam/index.js'
import { today } from '../time.js'
import type { HttpRequest } from './http-request.js'
import { enforceExternalSessionRate } from './external-session-rate.js'

/**
 * The signed cookie carrying `session.id` (PD-3). The row is the truth: a
 * revoked or expired row means the cookie is worth nothing, however fresh its
 * signature is. Signed with SESSION_SECRET; the default exists so the dev
 * server and the test harness can talk, never because a deployment may skip
 * the variable.
 */
export const SESSION_COOKIE = 'tajwal_session'

/** The value the fallback uses, so a test can assert production never returns it. */
export const DEV_SESSION_SECRET = 'tajwal-dev-session-secret'

/** A signing key shorter than this is not a key, whatever the environment. */
const MIN_SECRET_LENGTH = 32

/**
 * The key every session cookie is signed with.
 *
 * Outside development this is REQUIRED, the same way DATABASE_URL is required — a
 * fallback here is worse than a missing variable, because a missing variable stops
 * the process and a fallback ships. This one is a literal in a source file: if
 * SESSION_SECRET were ever absent in production, every cookie in the system would be
 * signed with a value anyone who can read the repository can forge, and nothing
 * anywhere would say so. The application would come up, log people in, and be wrong.
 *
 * Development and test keep the fallback, because a dev machine that will not boot
 * without a secret is a dev machine nobody sets up.
 */
export function sessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.SESSION_SECRET
  const isProduction = env.NODE_ENV === 'production'

  if (!secret) {
    if (isProduction) {
      throw new Error(
        'SESSION_SECRET is required in production: without it every session cookie ' +
          'would be signed with a value committed to this repository.',
      )
    }
    return DEV_SESSION_SECRET
  }

  if (isProduction && (secret === DEV_SESSION_SECRET || secret.length < MIN_SECRET_LENGTH)) {
    throw new Error(
      `SESSION_SECRET is not usable in production: it must be at least ${MIN_SECRET_LENGTH} ` +
        'characters and must not be the development value.',
    )
  }
  return secret
}

/**
 * Marks a route as reachable without a session — `/api/health` and
 * `/api/openapi.json`. Everything else sits behind the session.
 */
export const IS_PUBLIC_KEY = 'tajwal:public'
export const Public = (): CustomDecorator<string> => SetMetadata(IS_PUBLIC_KEY, true)

export function requestScope(req: { scopeContext?: ScopeContext }): ScopeContext {
  const ctx = req.scopeContext
  if (!ctx) throw new SessionInvalid()
  return ctx
}

/**
 * Loads the session and builds the per-request ScopeContext (realm, dated role
 * grants, permissions, data scopes, field visibility) once, so every guard,
 * interceptor and controller downstream reads the same principal. It never
 * decides what a permission means — that is `can()`'s job, via the permission
 * guard — and it never decides what a query may see, which is `scoped()`'s.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const req = context.switchToHttp().getRequest<HttpRequest>()
    const sessionId = req.signedCookies?.[SESSION_COOKIE]
    if (typeof sessionId !== 'string' || sessionId === '') throw new SessionInvalid()

    // Throws SessionInvalid itself when the row is revoked or expired.
    req.scopeContext = await buildScopeContext(sessionId, today())
    // The stream stays open and reconnects; each reconnect must not consume the
    // portal's ordinary HTTP budget (BD-B06). The edge exempts the same path.
    if (req.scopeContext.principal.realm === 'external' && req.originalUrl.split('?')[0] !== '/api/events') {
      await enforceExternalSessionRate(sessionId, context.switchToHttp().getResponse())
    }
    return true
  }
}
