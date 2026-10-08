import { effectiveSegmentPredicateForDay } from '../../segments/effective-segments.js'
import { UNATTRIBUTED_PAIR_ON_ITEM_DAY_SQL } from '../attribution-queue-reconciliation.js'
import type { QueueRecheck } from '../auto-close.js'

/**
 * `attribution_ambiguous` — subject `{person_id, entry_date}`. The event closer
 * (`resolveSettledAttributionAmbiguousItems`) runs only when the attribution chain answers for
 * a pair of that day, and only for an `open` item; a deferred/escalated item, or a day whose
 * unattributed pair was superseded by a segment edit (which attributes the new segment without
 * running the chain), is left behind. Cleared on the closer's own predicate
 * (`UNATTRIBUTED_PAIR_ON_ITEM_DAY_SQL`): no live pair on that person-day still lacks a contract
 * — AND at least one effective pair of the day is attributed. A day left with no effective
 * pair at all (every pair retired, none in its place) measured nothing, so it stays open, as
 * `over_20h_span` keeps a retired pair open. A legacy person-day-overlap item (migration 1140:
 * `evidence.contributions`) measures an overlap, not an unattributed pair, and is not touched.
 */
export const attributionAmbiguousRecheck: QueueRecheck = async (items, tx) => {
  if (items.length === 0) return []
  const { rows } = await tx.query<{ id: string; attributed_pairs: number }>(
    `SELECT q.id,
            (SELECT count(*)::int FROM punch_pair pp
              WHERE pp.legal_entity_id = q.legal_entity_id
                AND pp.person_id = q.subject_ref ->> 'person_id'
                AND pp.entry_date = (q.subject_ref ->> 'entry_date')::date
                AND pp.employment_contract_id IS NOT NULL
                AND ${effectiveSegmentPredicateForDay('pp')}) AS attributed_pairs
       FROM review_queue_item q
      WHERE q.id = ANY($1::text[])
        AND q.kind = 'attribution_ambiguous'
        AND q.subject_ref ->> 'person_id' IS NOT NULL
        AND q.subject_ref ->> 'entry_date' IS NOT NULL
        AND NOT (q.evidence ? 'contributions')
        AND NOT EXISTS (${UNATTRIBUTED_PAIR_ON_ITEM_DAY_SQL})`,
    [items.map((item) => item.id)],
  )
  return rows
    .filter((row) => row.attributed_pairs > 0)
    .map((row) => ({
      id: row.id,
      note: `أُغلق تلقائياً — لم يبقَ في هذا اليوم زوج بصمة بلا عقد: ${row.attributed_pairs} زوج فعّال منسوب إلى عقده`,
    }))
}
