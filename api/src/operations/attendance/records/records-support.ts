import { subjectRefKeysFor, type QueueKind } from '@tajwal/contracts'
import type pg from 'pg'
import { resolveQueueSlaForEntity } from '../cleaning/parameters.js'
import type { QueueItemSla } from '../cleaning/review-queue-writer.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

/**
 * Shared by `attribution.service.ts`, `payable.service.ts` and `alerts.service.ts` — small
 * reads none of the three owns exclusively, copied here rather than reached for in
 * `cleaning/parameters.ts` or `pairing.service.ts` (private to that module), the same
 * per-module duplication CONVENTIONS §4 already tolerates for `scopedByLegalEntity`.
 */

export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

/** The request's transaction when one is open, the app pool otherwise — `cleaning/
 *  parameters.ts`'s own `queryable()`, copied rather than imported (it is not exported). */
export function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/** `legal_entity.id` -> its `code` — the shape every rule resolution needs, `employment_
 *  contract`/`attendance_record` carry the id, `TargetingSubject.legal_entity` wants the code. */
export async function legalEntityCodeById(tx: Queryable, legalEntityId: string): Promise<string> {
  const { rows } = await tx.query<{ code: string }>('SELECT code FROM legal_entity WHERE id = $1', [
    legalEntityId,
  ])
  const code = rows[0]?.code
  if (code === undefined) {
    throw new Error(`records-support: no legal_entity row for id ${legalEntityId}`)
  }
  return code
}

/**
 * `role.code` -> `role.id`, exactly `pairing.service.ts:337-340`'s own shape — a bare
 * `SELECT`, never a mint. `0005_iam.sql:89-92` — "seeded, not created at runtime" — and
 * `0002_roles_and_grants.sql`'s grants let the application INSERT but never DELETE, so a
 * runtime mint can never be undone; it also collides with `pnpm db:seed` (a DIFFERENT id
 * for the SAME code hits `role_code_key`, 23505, killing the whole seed run) and, even
 * uncollided, ships a role with no `role_permission`/`user_role`, so escalation resolves
 * to a row that only LOOKS satisfied. `test/fixtures/p3/attendance-records.ts:945-964`'s
 * self-heal is a FIXTURE's, justified by per-test truncation (`setup.ts:57`) — it does not
 * transfer here. `attribution-chain.spec.ts`'s STEP 4 now seeds the catalogue itself
 * (`db/seed/access-control.ts`'s `seedRoles()`), which is where that obligation belongs.
 */
async function roleIdForCode(tx: Queryable, code: string): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>('SELECT id FROM role WHERE code = $1', [code])
  return rows[0]?.id ?? null
}

/** One kind's resolved SLA for one legal entity — `pairing.service.ts:243-257`'s own
 *  per-kind resolution, folded into one call since T08's callers only ever ask for one kind
 *  (or a small fixed set) at a time rather than a whole batch's worth. */
export async function queueItemSlaFor(
  tx: Queryable,
  legalEntityCode: string,
  kind: QueueKind,
): Promise<QueueItemSla> {
  const resolved = await resolveQueueSlaForEntity(legalEntityCode, kind)
  if (!resolved) {
    return { dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null }
  }
  return {
    dueAfterHours: resolved.sla.due_after_hours,
    escalatesToRoleId: await roleIdForCode(tx, resolved.sla.escalates_to_role),
    blocksClose: resolved.sla.blocks_close,
    queueSlaRuleId: resolved.ruleId,
  }
}

/**
 * The open item's id for a `(kind, subjectRef)` pair a caller just raised — the re-read
 * `raiseQueueItems`'s own `ON CONFLICT ... DO NOTHING` (no `RETURNING`) makes necessary on a
 * second call (PD-199's id trap). Scoped by `legalEntityId` (PD-231/PD-232): `0302:130-133`'s
 * partial UNIQUE is `(kind, subject_key)` with NO entity column, so an unscoped re-read can
 * return a FOREIGN entity's row id when two entities raise the same person-day/attribution
 * subject — the suppression itself is P3-FIX-08's (a schema change, not this lane's), but the
 * RE-READ is fixable today. `subject_ref` is rebuilt through `subjectRefKeysFor(kind)` — the
 * key NAMES are code-controlled (never request input) and safe to splice into the query text;
 * every VALUE stays a bound parameter.
 */
export async function openQueueItemId(
  tx: Queryable,
  kind: QueueKind,
  subjectRef: Record<string, string>,
  legalEntityId: string,
): Promise<string | null> {
  const keys = subjectRefKeysFor(kind, subjectRef)
  const pairs = keys.map((key, index) => `'${key}', $${index + 3}::text`).join(', ')
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = $1 AND legal_entity_id = $2 AND status <> 'resolved'
        AND subject_ref = jsonb_build_object(${pairs})
      ORDER BY detected_at DESC
      LIMIT 1`,
    [kind, legalEntityId, ...keys.map((key) => subjectRef[key as string])],
  )
  return rows[0]?.id ?? null
}
