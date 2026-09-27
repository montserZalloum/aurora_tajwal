import {
  type CanActivate,
  type CustomDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { createAuthService } from '../../kernel/iam/index.js'
import type { HttpRequest } from './http-request.js'
import { IS_PUBLIC_KEY, requestScope } from './session.guard.js'

/**
 * The authorisation half of the request path.
 *
 * `SessionGuard` proves WHO is calling. Nothing proved WHAT they may call.
 *
 * This is the third time this project has shipped a correct, well-tested component
 * that nothing wired to the request path, and it is the most expensive of the three.
 * `can()` has existed since P0-T07, and `api/test/authz/matrix*.spec.ts` exhaustively
 * asserts the role/permission matrix. `contextFromSession` filters a session's grants by realm — and
 * no controller ever called any of it. Every one of the twenty-four phase-0 endpoints
 * was reachable by ANY authenticated session, of EITHER realm. An external client rep
 * could read `GET /api/users` and enumerate every Tajwal staff account.
 *
 * It was found by a phase-1 gate spec (`gates/p1/scoped-external-rep.spec.ts`) whose
 * assertion is one line — "a rep cannot call a staff endpoint" — and which came back
 * with 200 where it wanted 403. The matrix suite could not find it, because it tests
 * `can()` in isolation, which is exactly the shape of the other two: a guard that is
 * present, green and dead (`saveRule()` never moving `version_hash`), and a service
 * with no route in front of it (the auth endpoints, behind 826 passing tests).
 *
 * So: FAIL CLOSED. An endpoint that declares no permission and is not `@Public()` is
 * refused, loudly, naming the handler. The alternative — allow what is undeclared —
 * would have let this same hole reappear the first time somebody added a controller and
 * forgot the decorator, which is precisely how it got here. A new endpoint therefore
 * cannot be reached at all until somebody has decided who may reach it, and that
 * decision has a row in the matrix (`api/test/authz/permission-coverage.spec.ts` fails
 * on a code that is not in the table).
 */

export const PERMISSION_KEY = 'tajwal:permission'

/**
 * The permission code an endpoint requires, as `<module>.<entity>.<action>` — the same
 * string the `permission` table holds and the authorisation matrix decides.
 *
 * Two codes may be given where one endpoint legitimately serves both realms: the rep's
 * `GET /persons` is authorised by `portals.person.read` and the staff one by
 * `identity.person.read` (PD-34). They are OR-ed, and the realm law inside `can()` is
 * what keeps that from widening anything: an external session can only ever satisfy a
 * `portals.*` code, whatever else is listed.
 */
export const RequirePermission = (...codes: readonly string[]): CustomDecorator<string> =>
  SetMetadata(PERMISSION_KEY, codes)

export const SELF_SERVICE_KEY = 'tajwal:self-service'

/**
 * Authenticated, but requiring no permission — a principal acting on ITSELF.
 *
 * `GET /auth/me` is the only one today. It is deliberately not `@Public()` (a 401 there
 * is the ordinary first second of a working day and the client must see it), and it
 * cannot require a permission either: the answer is the caller's own session, so
 * gating it on a grant would mean an account whose grants had lapsed could not discover
 * that they had. Anything that reads or writes somebody ELSE's data is not self-service,
 * whatever it is called.
 */
export const SelfService = (): CustomDecorator<string> => SetMetadata(SELF_SERVICE_KEY, true)

/** A refusal that is about authorisation, not authentication. 403, never 401. */
class PermissionDenied extends DomainError {
  constructor(codes: readonly string[]) {
    super({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: `this action requires one of: ${codes.join(', ')}`,
      details: { required: [...codes] },
    })
  }
}

/**
 * A handler that declared nothing. A 403 rather than a 500 because the caller is not
 * entitled to know whether the endpoint exists, but the message says plainly what is
 * wrong so the developer who added it finds out in the first minute rather than in a
 * penetration test.
 */
class PermissionNotDeclared extends DomainError {
  constructor(handler: string) {
    super({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: `${handler} declares no permission; add @RequirePermission, @SelfService or @Public`,
      details: { handler },
    })
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const selfService = this.reflector.getAllAndOverride<boolean>(SELF_SERVICE_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (selfService) return true

    const codes = this.reflector.getAllAndOverride<readonly string[]>(PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ])

    if (codes === undefined || codes.length === 0) {
      throw new PermissionNotDeclared(
        `${context.getClass().name}.${context.getHandler().name}`,
      )
    }

    const request = context.switchToHttp().getRequest<HttpRequest>()
    // `SessionGuard` runs first and has already put the context on the request; it
    // throws SessionInvalid when there is no live session, so by here there is one.
    const { principal } = requestScope(request)

    const auth = createAuthService()
    if (codes.some((code) => auth.can(principal, code))) return true

    // PD-474: a refused route is an audited attempt — one `read` event with
    // `outcome: denied` naming the route and the codes it wanted, so gate.md §3's
    // «the attempt appears in the audit endpoint» is true of every 403, not only the
    // portal sheets (PD-459). Written before the throw, outside any transaction (the
    // guard runs before the handler opens one), so the refusal cannot roll it back.
    await createAuditWriter().write({
      actorId: principal.userAccountId,
      actorRole: principal.roles[0] ?? null,
      realm: principal.realm,
      entityType: 'route',
      entityId: `${request.method} ${request.originalUrl.split("?")[0]}`,
      action: 'read',
      before: null,
      after: { outcome: 'denied', required: [...codes] },
      reason: null,
      reasonCodeId: null,
      ip: request.ip ?? null,
      station: null,
      requestId: request.requestId,
    })

    throw new PermissionDenied(codes)
  }
}
