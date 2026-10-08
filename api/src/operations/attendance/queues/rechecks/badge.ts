import {
  BADGE_TICKET_CLAIM_SQL,
  BADGE_TICKET_STILL_QUARANTINED_SQL,
} from '../../ingestion/badge-ticket-settlement.js'
import type { QueueRecheck } from '../auto-close.js'

/**
 * `unknown_badge` / `ambiguous_badge` — subject `{raw_badge, device_serial, period}`. The event
 * closer (`closeResolvedBadgeMappingItems`, end of a batch pass) applies the settlement
 * predicate only to tickets whose badge appears in THAT batch. This re-check applies the same
 * predicate (`badge-ticket-settlement.ts`) to every unresolved ticket regardless of batch: no
 * punch of the subject is still quarantined with the ticket's reason, AND an identifier now
 * claims a resolved punch of it. A subject whose punches left quarantine without an identifier
 * claiming any of them stays open.
 */
function badgeRecheck(kind: 'unknown_badge' | 'ambiguous_badge'): QueueRecheck {
  return async (items, tx) => {
    if (items.length === 0) return []
    const { rows } = await tx.query<{ id: string; raw_badge: string; device_serial: string; period: string; person_name_ar: string }>(
      `SELECT q.id, q.subject_ref ->> 'raw_badge' AS raw_badge,
              q.subject_ref ->> 'device_serial' AS device_serial,
              q.subject_ref ->> 'period' AS period,
              per.name_ar AS person_name_ar
         FROM review_queue_item q
         CROSS JOIN LATERAL (${BADGE_TICKET_CLAIM_SQL}
         ) claim
         JOIN person_identifier pi ON pi.id = claim.identifier_id
         JOIN person per ON per.id = pi.person_id
        WHERE q.id = ANY($1::text[])
          AND q.kind = $2
          AND NOT EXISTS (${BADGE_TICKET_STILL_QUARANTINED_SQL})`,
      [items.map((item) => item.id), kind],
    )
    return rows.map((row) => ({
      id: row.id,
      note:
        `أُغلق تلقائياً — لم تبقَ بصمة محجوزة للبطاقة ${row.raw_badge} على الجهاز ${row.device_serial} ` +
        `في ${row.period}، ونُسبت بصماتها إلى «${row.person_name_ar}» بمعرّف مسجّل`,
    }))
  }
}

export const unknownBadgeRecheck: QueueRecheck = badgeRecheck('unknown_badge')
export const ambiguousBadgeRecheck: QueueRecheck = badgeRecheck('ambiguous_badge')
