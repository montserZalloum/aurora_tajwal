import { NotFoundException } from '@nestjs/common'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'

/**
 * The handful of things this module's two lanes (P3-T12a's travel matrix, P3-T12b's device
 * registry and health) share, copied rather than imported across a module boundary — the
 * same reason `ingestion/import-support.ts`, `authorisation/authorisation-support.ts` and
 * `queues/queue-support.ts` each carry their own copy (CONVENTIONS §1: module boundaries go
 * through a module's own `index.ts`, and there is no shared
 * `operations/attendance/support.ts` for this wave's lanes to fight over).
 *
 * Kept to exactly these two exports (PD-223): P3-T12b reuses this file, and a third helper
 * added by either lane is how a shared file becomes a merge fight instead of a boundary.
 *
 * `scopedByLegalEntity` is `ingestion/import-support.ts:24-29`'s copy (identical to
 * `authorisation/authorisation-support.ts:35-40`'s; `queues/queue-support.ts:38`'s
 * `scopedQueueQuery` is a third, differently-named shape over a hardcoded `q.`-prefixed
 * column, so it is not the one copied here) — for P3-T12b's `DeviceService.list()`/`.health()`,
 * which take a real `ScopeContext`. `TravelMatrixService.put()` does not call it: `put()`'s
 * own `WriteContext` carries no `.scopes` array to filter on, so its site lookup scopes by
 * the caller's own `legalEntityId` directly (`travel-matrix.service.ts`), the same shape
 * `queue-support.ts:182-198`'s `readQueueItemDetailRow` uses for its write-side lookup.
 */

/** OWED, not dead: no query in this module calls either of the two names below yet.
 *  `TravelMatrixService.put()` (P3-T12a) doesn't need them — see the file header above.
 *  `DeviceService.list()`/`.health()` (P3-T12b) DO take a real `ScopeContext` and are the
 *  reason this pair is copied here rather than left out. */
export const LEGAL_ENTITY_SCOPE = { legal_entity: 'legal_entity_id' } as const

export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
  column = 'legal_entity_id',
): Q {
  return scoped(query, ctx, { legal_entity: column }) as Q
}

/** The "does not exist" → 404 translation every module in this phase carries
 *  (`queues/queue-support.ts:77-83`, used by `assignment.controller.ts:47` and
 *  `queue.controller.ts:40+`) — copied here rather than imported, for the same reason. */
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
