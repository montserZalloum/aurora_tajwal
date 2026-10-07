import type pg from 'pg'
import { createAuditWriter } from '../../../kernel/audit/index.js'

type Queryable = Pick<pg.Pool, 'query'>

export type PairedPunchClaim = {
  punchEventId: string
  punchPairId: string
}

/**
 * A committed pair is the system fact that closes open `unpaired_punch` and `orphan_out`
 * items for its events. Callers pass their transaction so the pair, queue resolution and audit
 * event commit or roll back together. Resolved items are immutable human decisions; deferred
 * or escalated items also remain untouched, so only an item still `open` is system-resolved.
 */
export async function resolvePairedUnpairedPunchItems(
  tx: Queryable,
  legalEntityId: string,
  claims: readonly PairedPunchClaim[],
): Promise<string[]> {
  const pairByPunch = new Map<string, string>()
  for (const claim of claims) {
    if (!pairByPunch.has(claim.punchEventId)) pairByPunch.set(claim.punchEventId, claim.punchPairId)
  }
  if (pairByPunch.size === 0) return []

  const punchEventIds = [...pairByPunch.keys()]
  const punchPairIds = punchEventIds.map((punchEventId) => pairByPunch.get(punchEventId)!)
  const { rows: beforeRows } = await tx.query<{
    id: string
    punch_pair_id: string
    before: Record<string, unknown>
  }>(
    `SELECT q.id, claim.punch_pair_id, to_jsonb(q) AS before
       FROM unnest($1::text[], $2::text[]) AS claim(punch_event_id, punch_pair_id)
       JOIN review_queue_item q
         ON q.subject_ref->>'punch_event_id' = claim.punch_event_id
      WHERE q.legal_entity_id = $3
        AND q.kind IN ('unpaired_punch', 'orphan_out')
        AND q.status = 'open'
      ORDER BY q.detected_at, q.id
      FOR UPDATE OF q`,
    [punchEventIds, punchPairIds, legalEntityId],
  )
  if (beforeRows.length === 0) return []

  const { rows: afterRows } = await tx.query<{ id: string; after: Record<string, unknown> }>(
    `UPDATE review_queue_item q
        SET status = 'resolved',
            resolution_kind = 'paired',
            resolution_ref = jsonb_build_object('punch_pair_id', claim.punch_pair_id),
            resolution_note = 'تمت المطابقة تلقائياً مع زوج البصمة',
            resolved_by = 'system',
            resolved_at = now(),
            updated_at = now()
       FROM unnest($1::text[], $2::text[]) AS claim(id, punch_pair_id)
      WHERE q.id = claim.id
        AND q.status = 'open'
      RETURNING q.id, to_jsonb(q) AS after`,
    [beforeRows.map((row) => row.id), beforeRows.map((row) => row.punch_pair_id)],
  )

  const beforeById = new Map(beforeRows.map((row) => [row.id, row.before]))
  await createAuditWriter().writeMany(
    afterRows.map((row) => ({
      actorId: 'system',
      legalEntityId,
      actorRole: '',
      realm: 'staff' as const,
      entityType: 'review_queue_item',
      entityId: row.id,
      action: 'update' as const,
      before: beforeById.get(row.id) ?? null,
      after: row.after,
      reason: 'Automatic punch pairing claimed this event and closed its open repair item.',
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })),
  )

  return afterRows.map((row) => row.id)
}
