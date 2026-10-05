import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'

type Queryable = Pick<pg.Pool, 'query'>

export type LatestUnauthorisedOvertimeReview = {
  attendanceRecordId: string
  itemId: string
  status: string
  resolutionKind: string | null
}

/** Reads the latest legal-entity-scoped queue state for each attendance person-day. */
export async function loadLatestUnauthorisedOvertimeReviews(
  legalEntityId: string,
  attendanceRecordIds: readonly string[],
  db: Queryable | Tx = appPool(),
): Promise<Map<string, LatestUnauthorisedOvertimeReview>> {
  if (attendanceRecordIds.length === 0) return new Map()
  const { rows } = await db.query<{
    attendance_record_id: string
    item_id: string
    status: string
    resolution_kind: string | null
  }>(
    `SELECT DISTINCT ON (ar.id)
            ar.id AS attendance_record_id, q.id AS item_id, q.status, q.resolution_kind
       FROM attendance_record ar
       JOIN review_queue_item q
         ON q.legal_entity_id = ar.legal_entity_id
        AND q.kind = 'unauthorised_overtime'
        AND q.subject_ref->>'employment_contract_id' = ar.employment_contract_id
        AND q.subject_ref->>'entry_date' = ar.entry_date::text
      WHERE ar.legal_entity_id = $1
        AND q.legal_entity_id = $1
        AND ar.id = ANY($2::text[])
      ORDER BY ar.id, q.updated_at DESC, q.detected_at DESC, q.created_at DESC, q.id DESC`,
    [legalEntityId, [...attendanceRecordIds]],
  )
  return new Map(rows.map((row) => [row.attendance_record_id, {
    attendanceRecordId: row.attendance_record_id,
    itemId: row.item_id,
    status: row.status,
    resolutionKind: row.resolution_kind,
  }]))
}

export function acceptedUnauthorisedOvertimeItemId(
  review: LatestUnauthorisedOvertimeReview | undefined,
): string | null {
  return review?.status === 'resolved' && review.resolutionKind === 'accepted_unauthorised'
    ? review.itemId
    : null
}
