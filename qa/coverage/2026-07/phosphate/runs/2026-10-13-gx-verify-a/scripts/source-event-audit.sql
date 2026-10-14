\set ON_ERROR_STOP on
BEGIN READ ONLY;
WITH aliases(alias) AS (
  VALUES ('E04'), ('E05'), ('E20'), ('E25'), ('E37'), ('E39')
), matched_people AS (
  SELECT a.alias, p.id AS person_id
  FROM aliases a
  JOIN person p ON p.name_ar = 'موظف اختبار ' || a.alias
), alias_match_counts AS (
  SELECT a.alias, count(mp.person_id)::integer AS person_matches
  FROM aliases a
  LEFT JOIN matched_people mp ON mp.alias = a.alias
  GROUP BY a.alias
), events AS (
  SELECT mp.alias, mp.person_id, pe.id AS event_id, pe.source_row_no,
         pe.punched_at, pe.punch_state, pe.resolution_status, pe.resolution_reason,
         pe.entry_date_provisional,
         (pe.punched_at AT TIME ZONE 'Asia/Amman')::date AS local_date
  FROM matched_people mp
  JOIN punch_event pe ON pe.person_id = mp.person_id
  WHERE (
    (mp.alias = 'E04' AND (
      (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-06-30' AND DATE '2026-07-02'
      OR (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-26' AND DATE '2026-08-02'))
    OR (mp.alias = 'E05' AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-21' AND DATE '2026-07-23')
    OR (mp.alias = 'E20' AND (
      (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-09' AND DATE '2026-07-13'
      OR (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-22' AND DATE '2026-07-24'))
    OR (mp.alias = 'E25' AND (
      (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-14' AND DATE '2026-07-16'
      OR (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-26' AND DATE '2026-07-29'
      OR (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-30' AND DATE '2026-08-02'))
    OR (mp.alias IN ('E37', 'E39') AND (
      (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-06-30' AND DATE '2026-07-02'
      OR (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN DATE '2026-07-30' AND DATE '2026-08-02'))
  )
)
SELECT jsonb_pretty(jsonb_build_object(
  'database', current_database(),
  'aliasMatchCounts', (SELECT jsonb_agg(jsonb_build_object('alias', alias, 'personMatches', person_matches) ORDER BY alias) FROM alias_match_counts),
  'events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'alias', e.alias,
      'sourceRowNoInImportedBatch', e.source_row_no,
      'eventKeyHash', md5('gx-a-source-audit:' || e.event_id),
      'localDate', to_char(e.local_date, 'YYYY-MM-DD'),
      'localTime', to_char(e.punched_at AT TIME ZONE 'Asia/Amman', 'HH24:MI:SS'),
      'direction', e.punch_state,
      'resolutionStatus', e.resolution_status,
      'resolutionReason', e.resolution_reason,
      'provisionalEntryDate', CASE WHEN e.entry_date_provisional IS NULL THEN NULL ELSE to_char(e.entry_date_provisional, 'YYYY-MM-DD') END,
      'pairOwners', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'pairKeyHash', md5('gx-a-source-audit:' || pp.id),
          'entryDate', to_char(pp.entry_date, 'YYYY-MM-DD'),
          'inLocal', to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD HH24:MI:SS'),
          'outLocal', CASE WHEN pp.out_at IS NULL THEN NULL ELSE to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD HH24:MI:SS') END,
          'method', pp.pairing_method,
          'active', pp.superseded_by_pair_id IS NULL,
          'supersededByPairKeyHash', CASE WHEN pp.superseded_by_pair_id IS NULL THEN NULL ELSE md5('gx-a-source-audit:' || pp.superseded_by_pair_id) END,
          'ownsEventAs', CASE
            WHEN pp.in_event_id = e.event_id AND pp.in_event_punched_at = e.punched_at THEN 'check_in'
            WHEN pp.out_event_id = e.event_id AND pp.out_event_punched_at = e.punched_at THEN 'check_out'
            ELSE 'unknown'
          END
        ) ORDER BY pp.entry_date, pp.in_at)
        FROM punch_pair pp
        WHERE pp.person_id = e.person_id
          AND ((pp.in_event_id = e.event_id AND pp.in_event_punched_at = e.punched_at)
            OR (pp.out_event_id = e.event_id AND pp.out_event_punched_at = e.punched_at))
      ), '[]'::jsonb),
      'queueRefs', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'queueKeyHash', md5('gx-a-source-audit:' || q.id),
          'kind', q.kind,
          'status', q.status,
          'resolution', q.resolution_kind
        ) ORDER BY q.created_at)
        FROM review_queue_item q
        WHERE q.subject_ref ->> 'punch_event_id' = e.event_id
          AND q.kind IN ('orphan_out', 'unpaired_punch')
      ), '[]'::jsonb)
    ) ORDER BY e.local_date, e.alias, e.punched_at, e.punch_state)
    FROM events e
  ), '[]'::jsonb)
));
ROLLBACK;
