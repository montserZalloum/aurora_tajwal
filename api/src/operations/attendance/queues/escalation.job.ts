import type { QueueKind } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'

/**
 * P3-T09 owns this file.
 *
 * WHY IT IS A FILE AND NOT A BODY IN THE BARREL. `index.ts` says of itself that «nothing in
 * a wave has a reason to edit this barrel», and until sub-wave B that was true — every lane
 * replaced only its own `*.factories.ts`. The two free functions with throwing bodies were
 * the exception, and they put P3-T09 and P3-T10 in the SAME file fifteen lines apart
 * (`escalateOverdueQueueItems` and `otPolicyReport`), which is the one real file collision
 * of this wave. Both are split out here, into files each lane already owns by `tasks.md`,
 * and the barrel re-exports them — so the barrel keeps its own rule and no lane opens it.
 *
 * §2.13's hourly pg-boss job: stamps `escalated_at` and `status = 'escalated'` on every item
 * past its `due_at`, and returns how many it moved.
 *
 * `asOf` IS A PARAMETER AND NEVER `now()`. The seed pins `detected_at` to fixed August-2026
 * literals (`api/db/seed/p3/queue.ts`) precisely so that «overdue» does not drift with the
 * calendar, and a job that read the clock could only be tested by moving the clock — which
 * is the shape that makes a suite pass in the morning and fail after lunch. There is no
 * HTTP route for a cron, so this is the surface `queue-sla-escalation.spec.ts` calls.
 *
 * `deferred` items are EXCLUDED inside their window and a deferral does not move `due_at`
 * (PD-155). On the first pass at or after `deferred_until`, reopen them before the ordinary
 * overdue update so the original SLA clock remains authoritative (BD-A14/B31).
 *
 * A NULL `due_at` is excluded by three-valued logic whatever predicate is written — index or
 * no index — so an item whose kind resolved no `queue_sla` rule is invisible to this job
 * forever. That is not this job's defect to fix; it is why `queue_sla_rule_id` is now
 * written at detection (P3-FIX-05).
 *
 * P6-T09 ADDITIVE (spec §2.6, PD-465): `runStationEscalation`'s queue-kind sweep needs to
 * know WHICH items this UPDATE touched — not merely how many — so it can raise one
 * `escalation` notification per escalated item to the `queue_sla` rule's role within the
 * item's scope. `escalateOverdueQueueItemsReturning` runs the IDENTICAL UPDATE (same WHERE,
 * same SET) with a `RETURNING` clause, and `escalateOverdueQueueItems` becomes a thin
 * wrapper over it (`rows.length` is exactly the old `rowCount ?? 0`) — one query, one
 * behaviour, never re-run twice for one call. `gates/p3/queue-sla-escalation.spec.ts` and
 * M9 case 2 both call the count-returning form directly and are unaffected: the SQL text
 * and the rows it touches are unchanged, only what the function hands back grew a sibling.
 */
export type EscalatedQueueItem = {
  id: string
  kind: QueueKind
  department_id: string | null
  site_id: string | null
  legal_entity_id: string
  escalates_to_role_id: string | null
}

export async function escalateOverdueQueueItemsReturning(tx: Tx, asOf: string): Promise<EscalatedQueueItem[]> {
  // A due deferral is actionable again even if its original due_at is still in the future.
  // Keep the deferral timestamp and reason as the last human decision; only status moves.
  await tx.query(
    `UPDATE review_queue_item
        SET status = 'open'
      WHERE status = 'deferred' AND deferred_until <= $1::timestamptz`,
    [asOf],
  )
  const { rows } = await tx.query<EscalatedQueueItem>(
    `UPDATE review_queue_item
        SET status = 'escalated', escalated_at = $1::timestamptz
      WHERE status = 'open' AND due_at IS NOT NULL AND due_at < $1::timestamptz
      RETURNING id, kind, department_id, site_id, legal_entity_id, escalates_to_role_id`,
    [asOf],
  )
  return rows
}

export async function escalateOverdueQueueItems(tx: Tx, asOf: string): Promise<number> {
  return (await escalateOverdueQueueItemsReturning(tx, asOf)).length
}
