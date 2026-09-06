import { NotFoundException } from '@nestjs/common'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * The handful of things this surface's controller and service both need, copied rather than
 * imported across a module boundary — exactly as `operations/attendance/ingestion/import-
 * support.ts` copies the same pattern from `kernel/org/support.ts` (CONVENTIONS §1: module
 * boundaries go through a module's own `index.ts`; there is no shared
 * `operations/attendance/support.ts` or `surfaces/support.ts` for this wave's lanes to fight
 * over, and `surfaces/sync` is its own module besides).
 */

/**
 * Builds the `WriteContext` every repository write needs (`platform/db/repository.ts`) from
 * the request's `ScopeContext` (`SessionGuard`) plus the request/trace ids `bootstrap.ts`'s
 * request-context middleware stamps on every call. Byte-for-byte
 * `ingestion/import-support.ts`'s own `writeContextFrom` — there is no third way to build one.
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

/**
 * `sync_outbox_receipt` (0305:170-207) carries NO `legal_entity_id` of its own — a receipt
 * is addressed to a DEVICE (`device_client_id`), and the device is what carries the legal
 * entity (`sync_device_client.legal_entity_id`, 0305:108). So every scoped read this surface
 * makes joins `sync_device_client AS sdc` and scopes on ITS column, never on a bare
 * `legal_entity_id` the target table does not have — the default below assumes exactly that
 * alias. A read with no `ScopeContext` at all still throws `MissingScopeContext` at 500
 * (`kernel/iam/index.ts`'s `scoped()`), which is what makes an unscoped query impossible to
 * ship rather than merely discouraged.
 */
export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
  column = 'sdc.legal_entity_id',
): Q {
  return scoped(query, ctx, { legal_entity: column }) as Q
}

/** The repositories throw `… does not exist` for a row that is not there — translated to a
 *  404 the same way `ingestion/import-support.ts`'s own `notFoundOn404` does. */
export function notFoundOn404(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}
