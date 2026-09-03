import { NotFoundException } from '@nestjs/common'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * Small helpers shared by this lane's own three files (`shift-type.service.ts`,
 * `cycle.service.ts`, the controllers) — the same reason `kernel/org/support.ts` exists,
 * and kept OUT of `index.ts` because none of it is the module's public surface (index.ts's
 * own rule: "the module's ONLY public surface"). Nothing here is reused from `kernel/org`
 * directly: module boundaries go through a module's own `index.ts` (CONVENTIONS §1), and
 * copying the few lines below is cheaper than a cross-module import that does not exist.
 */

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a bug, not `undefined`. */
export function onlyRow<T>(rows: readonly T[], what: string, id: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`${what} ${id} does not exist`)
  return row
}

/**
 * The "does not exist" → 404 translation `kernel/org`'s controllers share, the same
 * pattern `RuleSetController.get` uses: services throw a plain `Error` naming the row, and
 * only the HTTP layer knows that means 404.
 */
export async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/**
 * The mandatory scope predicate for this lane's two catalogue tables (CONVENTIONS §4).
 *
 * ONLY `legal_entity`, deliberately — the same reasoning `contract.repository.ts` (kernel/
 * identity) records: `scoped()` fails CLOSED per dimension, so naming `site` here would
 * make every context that grants no site scope (every staff context `app.asStaff()` seeds,
 * with one unrestricted `legal_entity` scope and nothing else) answer with no rows at all.
 */
export const LEGAL_ENTITY_SCOPE = { legal_entity: 'legal_entity_id' } as const

export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
): Q {
  return scoped(query, ctx, LEGAL_ENTITY_SCOPE) as Q
}

/**
 * Builds the `WriteContext` every repository write needs (`platform/db/repository.ts`)
 * from the request's `ScopeContext` (`SessionGuard`) plus the request/trace ids
 * `bootstrap.ts`'s request-context middleware stamps on every call — the same shape
 * `kernel/org/support.ts`'s `writeContextFrom` builds, copied rather than imported for the
 * module-boundary reason above.
 */
export function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
  }
}
