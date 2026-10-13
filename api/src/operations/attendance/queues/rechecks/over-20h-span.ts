import { refreshMeasuredQueueEvidence } from '../evidence.js'
import { gracePolicyParameters } from '@tajwal/contracts'
import { resolveCleaningParameters } from '../../cleaning/parameters.js'
import type { QueueRecheck } from '../auto-close.js'

/**
 * `over_20h_span` — subject `{punch_pair_id}`. Raised by pairing (`pairing.service.ts`, the
 * batch's `grace_policy.max_span_hours`) and by a T-6 completion (`punches.service.ts`, which
 * writes the ceiling it used into `evidence.max_span_hours`). No event closer exists; a re-pair
 * that shortens the pair in place, or a segment edit that supersedes it, leaves the item open.
 *
 * Cleared when, measured now:
 *   · the pair is still live and its duration is within the ceiling; or
 *   · the pair was superseded, its replacement chain ends at a live pair within the ceiling,
 *     and NO live segment of the same person overlapping the old pair's interval is over it
 *     (a segment edit links every retired row to its FIRST replacement only).
 * The ceiling is `evidence.max_span_hours` when the raiser recorded it, else the policy the
 * raiser resolved (`resolveCleaningParameters` on the batch). That policy value is the
 * NARROWEST ceiling pairing applies (a 24-hour roster day only widens it), so a span measured
 * within it is within whatever the raiser used. A pair retired with no successor (a segment
 * that supersedes itself), a broken chain or a missing pair stays open — the same reading as
 * `daily-sheet-readiness.ts`'s replacement-chain predicate.
 */
export const over20hSpanRecheck: QueueRecheck = async (items, tx) => {
  const subjects = items.flatMap((item) => {
    const pairId = item.subject_ref.punch_pair_id
    return typeof pairId === 'string' ? [{ item, pairId }] : []
  })
  if (subjects.length === 0) return []
  const { rows } = await tx.query<{
    id: string
    import_batch_id: string | null
    superseded: boolean
    duration_seconds: number
    terminal_duration_seconds: number | null
    max_overlapping_live_seconds: number | null
  }>(
    `SELECT item.id, p.import_batch_id,
            p.superseded_by_pair_id IS NOT NULL AS superseded,
            p.duration_seconds,
            terminal.duration_seconds AS terminal_duration_seconds,
            overlap.max_seconds AS max_overlapping_live_seconds
       FROM unnest($1::text[], $2::text[], $3::text[]) AS item(id, legal_entity_id, punch_pair_id)
       JOIN punch_pair p ON p.id = item.punch_pair_id AND p.legal_entity_id = item.legal_entity_id
       LEFT JOIN LATERAL (
         WITH RECURSIVE chain AS (
           SELECT n.id::text AS id, n.superseded_by_pair_id::text AS next_id, n.duration_seconds,
                  ARRAY[p.id::text, n.id::text] AS visited
             FROM punch_pair n
            WHERE n.id = p.superseded_by_pair_id AND n.id <> p.id AND n.legal_entity_id = p.legal_entity_id
           UNION ALL
           SELECT n.id::text, n.superseded_by_pair_id::text, n.duration_seconds, chain.visited || n.id::text
             FROM punch_pair n
             JOIN chain ON n.id::text = chain.next_id
            WHERE n.legal_entity_id = p.legal_entity_id AND NOT n.id::text = ANY(chain.visited)
         )
         SELECT duration_seconds FROM chain WHERE next_id IS NULL LIMIT 1
       ) terminal ON p.superseded_by_pair_id IS NOT NULL
       LEFT JOIN LATERAL (
         SELECT max(o.duration_seconds)::int AS max_seconds
           FROM punch_pair o
          WHERE o.legal_entity_id = p.legal_entity_id
            AND o.person_id = p.person_id
            AND o.superseded_by_pair_id IS NULL
            AND tstzrange(o.in_at, o.out_at, '[)') && tstzrange(p.in_at, p.out_at, '[)')
       ) overlap ON p.superseded_by_pair_id IS NOT NULL`,
    [subjects.map((s) => s.item.id), subjects.map((s) => s.item.legal_entity_id), subjects.map((s) => s.pairId)],
  )

  const policyByBatch = new Map<string, number>()
  const policyCeiling = async (batchId: string | null): Promise<number> => {
    if (batchId === null) return gracePolicyParameters.parse({}).max_span_hours
    const known = policyByBatch.get(batchId)
    if (known !== undefined) return known
    const hours = (await resolveCleaningParameters(batchId)).maxSpanHours
    policyByBatch.set(batchId, hours)
    return hours
  }

  const itemById = new Map(subjects.map((s) => [s.item.id, s.item]))
  const cleared: { id: string; note: string }[] = []
  for (const row of rows) {
    const item = itemById.get(row.id)!
    const recorded = item.evidence.max_span_hours
    const maxHours =
      typeof recorded === 'number' && Number.isFinite(recorded) && recorded > 0
        ? recorded
        : await policyCeiling(item.import_batch_id ?? row.import_batch_id)
    const ceiling = maxHours * 3600
    if (!row.superseded) {
      if (row.duration_seconds <= ceiling) {
        cleared.push({
          id: row.id,
          note: `أُغلق تلقائياً — مدة الزوج الآن ${hoursText(row.duration_seconds)} س ضمن الحد ${maxHours} س`,
        })
      }
      else {
        await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: item.legal_entity_id,
          kind: 'over_20h_span', subject_ref: item.subject_ref,
          evidence: { duration_seconds: row.duration_seconds } }])
      }
      continue
    }
    if (row.terminal_duration_seconds === null || row.terminal_duration_seconds > ceiling) continue
    if (row.max_overlapping_live_seconds !== null && row.max_overlapping_live_seconds > ceiling) continue
    cleared.push({
      id: row.id,
      note:
        `أُغلق تلقائياً — استُبدل الزوج بمقطع مدته ${hoursText(row.terminal_duration_seconds)} س ` +
        `ضمن الحد ${maxHours} س، ولا مقطع فعّال في الفترة نفسها يتجاوزه`,
    })
  }
  return cleared
}

function hoursText(seconds: number): string {
  return String(Math.round((seconds / 3600) * 100) / 100)
}
