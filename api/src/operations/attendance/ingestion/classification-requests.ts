import { ulid } from 'ulid'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * PD-542 — import-side classification requests. This file owns the SQL
 * that turns the exact record ids Station D just paid into department × month
 * requests. Attendance deliberately has no import from `operations/classification`;
 * the classification module subscribes to the post-commit hook below.
 *
 * `attendance_record.department_id` is the runner's department key. A null value
 * must use contract scope because `runner.ts:1718-1776` filters department runs on
 * that record column and would never visit the record otherwise. The request is
 * durable before the hook is fired; a hook failure is logged by the importing
 * service, and the rollout backfill can find any gap left by a database failure.
 *
 * Pending requests coalesce by scope and month. `source_ref` remains the first
 * batch id and `source_refs` records all later batch ids that joined the request,
 * so T-5 can show the shared request on each batch without opening duplicate runs.
 */

export type ClassificationRequestHookEvent = { legalEntityId: string }

export const classificationRequestHooks = createHookRegistry<ClassificationRequestHookEvent>(
  'classification_request',
)

export type EnqueueClassificationRequestsOptions = {
  sourceKind: 'import' | 'import_rerun' | 'badge_reprocess' | 'backfill' | 'manual' | 'sweep' | 'rule_activation'
  sourceRef: string | null
  actorId: string | null
  legalEntityId: string
}

type GroupRow = {
  department_id: string | null
  employment_contract_id: string
  period: string
}

export type ClassificationRequestScope = {
  scopeKind: 'department' | 'contract'
  scopeRef: string
  period: string
}

export type EnqueuedClassificationRequestScope = {
  scope: ClassificationRequestScope
  requestId: string
}

/** Insert/coalesce known scopes on the caller's transaction (used by activation and sweep). */
export async function enqueueClassificationRequestScopes(
  tx: Tx,
  scopes: readonly ClassificationRequestScope[],
  options: EnqueueClassificationRequestsOptions,
): Promise<EnqueuedClassificationRequestScope[]> {
  const enqueued: EnqueuedClassificationRequestScope[] = []
  for (const scope of scopes) {
    const lockKey = JSON.stringify([
      options.legalEntityId,
      scope.scopeKind,
      scope.scopeRef,
      scope.period,
    ])
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey])
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
          source_ref, source_refs, requested_by)
       VALUES ($1, $2, $3, $4, $5, $6, ARRAY[$6]::text[], $7,
               CASE WHEN $7::text IS NULL THEN '{}'::text[] ELSE ARRAY[$7::text] END,
               $8)
       ON CONFLICT (legal_entity_id, scope_kind, scope_ref, period)
         WHERE status = 'pending'
       DO UPDATE SET
         source_ref = COALESCE(classification_request.source_ref, EXCLUDED.source_ref),
         source_refs = CASE
           WHEN EXCLUDED.source_ref IS NULL
             OR EXCLUDED.source_ref = ANY(classification_request.source_refs)
             THEN classification_request.source_refs
           ELSE array_append(classification_request.source_refs, EXCLUDED.source_ref)
         END,
         source_kinds = (
           SELECT array_agg(DISTINCT source_kind ORDER BY source_kind)
             FROM unnest(classification_request.source_kinds ||
                         ARRAY[classification_request.source_kind]::text[] ||
                         EXCLUDED.source_kinds) AS source_kinds(source_kind)
         ),
         requested_by = CASE WHEN EXCLUDED.source_kind = 'rule_activation'
                             THEN EXCLUDED.requested_by
                             ELSE classification_request.requested_by END
       RETURNING id`,
      [
        ulid(),
        options.legalEntityId,
        scope.scopeKind,
        scope.scopeRef,
        scope.period,
        options.sourceKind,
        options.sourceRef,
        options.actorId,
      ],
    )
    const requestId = rows[0]?.id
    if (!requestId) throw new Error('classification request enqueue returned no row')
    enqueued.push({ scope, requestId })
  }
  return enqueued
}

/**
 * Create/coalesce one durable request for each department-or-contract × month in
 * `recordIds`. Calls are made after import stations have committed and outside an
 * ambient transaction, so the hook only runs after every insert is committed.
 */
export async function enqueueClassificationRequests(
  recordIds: readonly string[],
  options: EnqueueClassificationRequestsOptions,
): Promise<number> {
  if (recordIds.length === 0) return 0

  const { rows } = await appPool().query<GroupRow>(
    `SELECT DISTINCT ar.department_id, ar.employment_contract_id,
            to_char(ar.entry_date, 'YYYY-MM') AS period
       FROM attendance_record ar
      WHERE ar.id = ANY($1::text[])
        AND ar.legal_entity_id = $2
      ORDER BY 3, 1 NULLS LAST, 2`,
    [recordIds, options.legalEntityId],
  )

  const scopes = new Map<string, ClassificationRequestScope>()
  for (const row of rows) {
    const scopeKind = row.department_id === null ? 'contract' : 'department'
    const scopeRef = row.department_id ?? row.employment_contract_id
    const key = `${scopeKind}|${scopeRef}|${row.period}`
    scopes.set(key, { scopeKind, scopeRef, period: row.period })
  }

  const enqueued = await withTransaction((tx) =>
    enqueueClassificationRequestScopes(tx, [...scopes.values()], options),
  )

  if (scopes.size > 0) await classificationRequestHooks.run({ legalEntityId: options.legalEntityId })
  return enqueued.length
}
