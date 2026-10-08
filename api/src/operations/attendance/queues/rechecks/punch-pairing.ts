import type { QueueRecheck } from '../auto-close.js'

/**
 * `unpaired_punch` / `orphan_out` — subject `{punch_event_id}` (`pairing.service.ts`, the
 * KEPT residue of the pairing machine only). The event closer
 * (`paired-punch-queue-reconciliation.ts`) closes an item at the moment a pair claims its
 * event, but only while the item is `open`: a deferred or escalated one, or a pair written by
 * a path that never calls it, is left behind. This re-check measures, for every unresolved
 * item, whether the condition — «a kept punch with no partner» — still holds:
 *
 *   · a LIVE pair (`superseded_by_pair_id IS NULL`) now claims the event, as its in or its
 *     out → the punch is paired;
 *   · the punch is no longer `kept`: cleaning has since judged it a duplicate of another kept
 *     punch (`collapsed_duplicate`) or noise (`discarded_noise`). The raiser never queues a
 *     non-kept punch («a second ticket would mis-state that verdict»), so the same system
 *     verdict that would not raise it is what clears it — the note says so.
 *
 * A punch that no longer exists, or exists only under a superseded pair, stays open: nothing
 * was measured.
 */
function punchPairingRecheck(): QueueRecheck {
  return async (items, tx) => {
    const subjects = items.flatMap((item) => {
      const punchEventId = item.subject_ref.punch_event_id
      return typeof punchEventId === 'string' ? [{ id: item.id, le: item.legal_entity_id, punchEventId }] : []
    })
    if (subjects.length === 0) return []
    const { rows } = await tx.query<{
      id: string
      cleaning_state: string
      pair_id: string | null
      in_at: string | null
      out_at: string | null
    }>(
      `SELECT item.id, pe.cleaning_state, pp.id AS pair_id,
              to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD HH24:MI') AS in_at,
              to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD HH24:MI') AS out_at
         FROM unnest($1::text[], $2::text[], $3::text[]) AS item(id, legal_entity_id, punch_event_id)
         JOIN punch_event pe
           ON pe.id = item.punch_event_id AND pe.legal_entity_id = item.legal_entity_id
         LEFT JOIN LATERAL (
           SELECT p.id, p.in_at, p.out_at
             FROM punch_pair p
            WHERE p.legal_entity_id = pe.legal_entity_id
              AND (p.in_event_id = pe.id OR p.out_event_id = pe.id)
              AND p.superseded_by_pair_id IS NULL
            ORDER BY p.created_at DESC, p.id
            LIMIT 1
         ) pp ON TRUE`,
      [subjects.map((s) => s.id), subjects.map((s) => s.le), subjects.map((s) => s.punchEventId)],
    )
    return rows.flatMap((row) => {
      if (row.pair_id !== null) {
        return [{
          id: row.id,
          note: `أُغلق تلقائياً — اقترنت البصمة بزوج فعّال: دخول ${row.in_at} – خروج ${row.out_at}`,
        }]
      }
      if (row.cleaning_state === 'collapsed_duplicate') {
        return [{
          id: row.id,
          note: 'أُغلق تلقائياً — صنّف التنظيف البصمة تكراراً لبصمة أخرى محفوظة، فلم تعد بصمة تنتظر الاقتران',
        }]
      }
      if (row.cleaning_state === 'discarded_noise') {
        return [{
          id: row.id,
          note: 'أُغلق تلقائياً — صنّف التنظيف البصمة ضجيجاً (دخول وخروج متقاربان)، فلم تعد بصمة تنتظر الاقتران',
        }]
      }
      return []
    })
  }
}

export const unpairedPunchRecheck: QueueRecheck = punchPairingRecheck()
export const orphanOutRecheck: QueueRecheck = punchPairingRecheck()
