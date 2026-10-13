import type { MeasuredQueueKind } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { excludedFromRecheckSql } from './auto-close.js'

export type QueueEvidenceMeasurement = {
  legal_entity_id: string
  kind: MeasuredQueueKind
  subject_ref: Record<string, unknown>
  evidence: Record<string, unknown>
}

/** Latest measured evidence on the SAME unresolved subject (PD-722). Caller holds the
 * queue lock from raising/re-checking; no lifecycle, SLA or pricing inputs are changed.
 * Merge measured keys so provenance survives; cutover and frozen findings stay untouched.
 * Like raiseQueueItems, duplicate subjects use the first measurement in the batch. */
export async function refreshMeasuredQueueEvidence(
  tx: Pick<Tx, 'query'>,
  measurements: readonly QueueEvidenceMeasurement[],
): Promise<void> {
  if (measurements.length === 0) return
  await tx.query(
    `UPDATE review_queue_item q
        SET evidence = q.evidence || m.evidence, updated_at = now()
       FROM (SELECT DISTINCT ON (r.legal_entity_id, r.kind, r.subject_ref) r.*
               FROM jsonb_to_recordset($1::jsonb) AS r(
                 legal_entity_id text, kind text, subject_ref jsonb, evidence jsonb, ord int)
              ORDER BY r.legal_entity_id, r.kind, r.subject_ref, r.ord) m
      WHERE q.legal_entity_id = m.legal_entity_id AND q.kind = m.kind
        AND q.subject_ref = m.subject_ref AND q.status <> 'resolved'
        AND NOT ${excludedFromRecheckSql('q')}
        AND NOT (m.evidence ? 'plan_id')
        AND q.evidence IS DISTINCT FROM q.evidence || m.evidence`,
    [JSON.stringify(measurements.map((row, ord) => ({ ...row, ord })))],
  )
}
