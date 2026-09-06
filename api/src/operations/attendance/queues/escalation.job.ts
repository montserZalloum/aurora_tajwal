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
 * `deferred` items are EXCLUDED and a deferral does not move `due_at` (PD-155): the
 * deferral is the human saying «not yet, and here is the reason», and escalating it anyway
 * would escalate the fact that somebody answered.
 *
 * A NULL `due_at` is excluded by three-valued logic whatever predicate is written — index or
 * no index — so an item whose kind resolved no `queue_sla` rule is invisible to this job
 * forever. That is not this job's defect to fix; it is why `queue_sla_rule_id` is now
 * written at detection (P3-FIX-05).
 */
export async function escalateOverdueQueueItems(tx: Tx, asOf: string): Promise<number> {
  const result = await tx.query(
    `UPDATE review_queue_item
        SET status = 'escalated', escalated_at = $1::timestamptz
      WHERE status = 'open' AND due_at IS NOT NULL AND due_at < $1::timestamptz`,
    [asOf],
  )
  return result.rowCount ?? 0
}
