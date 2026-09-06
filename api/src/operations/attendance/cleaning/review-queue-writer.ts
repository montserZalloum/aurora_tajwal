import {
  subjectRefKeysFor,
  type QueueKind,
  type QueueSeverity,
  type SubjectRefByQueueKind,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { Tx } from '../../../platform/db/tx.js'

type Queryable = Pick<Tx, 'query'>

/** One kind's resolved SLA — or the all-null/false shape a caller uses when no rule set is
 *  active (`resolveCleaningParameters`'s sibling, `resolveQueueSlaFor`, returns `null` in
 *  that case; the writer below is what turns that into the row's three SLA columns). */
export type QueueItemSla = {
  dueAt: string | null
  escalatesToRoleId: string | null
  blocksClose: boolean
}

export type QueueItemWrite<K extends QueueKind> = {
  kind: K
  subjectRef: SubjectRefByQueueKind[K]
  evidence: Record<string, unknown>
  personId?: string | null
  siteId?: string | null
  departmentId?: string | null
  importBatchId?: string | null
  period?: string | null
  severity?: QueueSeverity
  /** CONVENTIONS §3 — the batch's own `legal_entity_id`. Every caller already holds it;
   *  omitting it lets the column default silently land the ticket in the wrong entity. */
  legalEntityId: string
}

/**
 * Raises one `review_queue_item` per write, `INSERT … ON CONFLICT DO NOTHING` against
 * `review_queue_item_one_open_per_subject` (the partial UNIQUE on `(kind, subject_key) WHERE
 * status <> 'resolved'`) — a detector re-running over the same import raises one row, not a
 * duplicate open item.
 *
 * `subject_ref` is built from `subjectRefKeysFor(kind)` EXACTLY — no extra key, because an
 * extra key is a different `subject_key` (`md5(subject_ref::text)`) and therefore a
 * duplicate open item under a different digest.
 *
 * This lane does NOT own reading, assigning, deferring, escalating or resolving items — that
 * is P3-T09's `QueueService`.
 */
export async function raiseQueueItems(
  tx: Queryable,
  items: readonly QueueItemWrite<QueueKind>[],
  slaFor: (kind: QueueKind) => QueueItemSla,
): Promise<number> {
  let raised = 0
  for (const item of items) {
    const keys = subjectRefKeysFor(item.kind)
    const subjectRef: Record<string, unknown> = {}
    for (const key of keys) {
      subjectRef[key as string] = (item.subjectRef as Record<string, unknown>)[key as string]
    }
    const sla = slaFor(item.kind)

    const result = await tx.query(
      `INSERT INTO review_queue_item
         (id, legal_entity_id, kind, subject_ref, evidence, person_id, site_id, department_id,
          import_batch_id, period, severity, due_at, escalates_to_role_id, blocks_close)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13, $14)
       ON CONFLICT (kind, subject_key) WHERE status <> 'resolved' DO NOTHING`,
      [
        ulid(),
        item.legalEntityId,
        item.kind,
        JSON.stringify(subjectRef),
        JSON.stringify(item.evidence),
        item.personId ?? null,
        item.siteId ?? null,
        item.departmentId ?? null,
        item.importBatchId ?? null,
        item.period ?? null,
        item.severity ?? 'normal',
        sla.dueAt,
        sla.escalatesToRoleId,
        sla.blocksClose,
      ],
    )
    raised += result.rowCount ?? 0
  }
  return raised
}
