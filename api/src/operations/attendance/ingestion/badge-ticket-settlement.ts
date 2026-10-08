/**
 * WHEN AN `unknown_badge` / `ambiguous_badge` TICKET IS SETTLED (PD-504) — the one predicate,
 * shared by the event closer (`import.service.ts`'s `closeResolvedBadgeMappingItems`, which
 * runs at the end of a batch pass for the badges that batch holds) and the hourly re-check
 * (`queues/rechecks/badge.ts`, every open ticket in every batch). Both fragments are SQL over a
 * `review_queue_item` aliased `q`; the subject is `(raw_badge, device_serial, period)`.
 *
 *   · `BADGE_TICKET_STILL_QUARANTINED_SQL` — a punch of the subject still quarantined with the
 *     ticket's own reason (used under `NOT EXISTS`);
 *   · `BADGE_TICKET_CLAIM_SQL` — the `person_identifier` that now claims a RESOLVED punch of the
 *     subject on its own day, device scope first (a `LATERAL` body, one row).
 */

/** The month an `unknown_badge` ticket's subject names — `queueItemForVerdict`'s
 *  `on.slice(0, 7)` in SQL, with the fallback `assembleQuarantined`'s own join uses. */
export const PUNCH_PERIOD_SQL =
  `to_char(coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date), 'YYYY-MM')`

export const BADGE_TICKET_CLAIM_SQL = `
         SELECT pi.id AS identifier_id
           FROM punch_event pe
           JOIN device d ON d.serial = pe.device_serial
           JOIN person_identifier pi
             ON pi.kind IN ('client_badge', 'biotime_id')
            AND pi.person_id = pe.person_id
            AND pi.value = pe.raw_badge
            AND (
              pi.scope_device_serial = pe.device_serial
              OR (
                pi.scope_device_serial IS NULL
                AND pi.scope_site_id = d.site_id
                AND NOT EXISTS (
                  SELECT 1 FROM person_identifier device_pi
                   WHERE device_pi.kind IN ('client_badge', 'biotime_id')
                     AND device_pi.value = pe.raw_badge
                     AND device_pi.scope_device_serial = pe.device_serial
                     AND device_pi.valid_from <= coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
                     AND (device_pi.valid_to IS NULL OR coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date) < device_pi.valid_to)
                )
              )
            )
            AND pi.valid_from <= coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
            AND (
              pi.valid_to IS NULL
              OR coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date) < pi.valid_to
            )
          WHERE pe.legal_entity_id = q.legal_entity_id
            AND pe.raw_badge = q.subject_ref ->> 'raw_badge'
            AND pe.device_serial = q.subject_ref ->> 'device_serial'
            AND ${PUNCH_PERIOD_SQL} = q.subject_ref ->> 'period'
            AND pe.resolution_status = 'resolved'
          ORDER BY (pi.scope_device_serial = pe.device_serial) DESC, pe.punched_at DESC, pi.valid_from DESC
          LIMIT 1`

export const BADGE_TICKET_STILL_QUARANTINED_SQL = `
              SELECT 1 FROM punch_event pe
               WHERE pe.legal_entity_id = q.legal_entity_id
                 AND pe.raw_badge = q.subject_ref ->> 'raw_badge'
                 AND pe.device_serial = q.subject_ref ->> 'device_serial'
                 AND ${PUNCH_PERIOD_SQL} = q.subject_ref ->> 'period'
                 AND pe.resolution_status = 'quarantined'
                 AND pe.resolution_reason = q.kind`
