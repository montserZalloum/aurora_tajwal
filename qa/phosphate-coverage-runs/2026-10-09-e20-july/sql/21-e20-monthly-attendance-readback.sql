-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Guarded read-only system truth for E20 July attendance, current classification, leave, sheets and review items.
-- PHO-E20 is the imported alias badge; no person names or database identifiers are emitted.
BEGIN READ ONLY;
WITH subject AS (
  SELECT DISTINCT person_id FROM punch_event
  WHERE raw_badge = 'PHO-E20' AND person_id IS NOT NULL
), days AS (
  SELECT d::date AS entry_date
  FROM generate_series(DATE '2026-07-01', DATE '2026-07-31', INTERVAL '1 day') d
), raw AS (
  SELECT COALESCE(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date) AS entry_date,
         jsonb_agg(jsonb_build_object(
           'local_at', to_char(pe.punched_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI:SS'),
           'direction', pe.punch_state,
           'device', COALESCE(pe.device_name, pe.device_serial, 'unknown'),
           'resolution_status', pe.resolution_status,
           'paired', EXISTS (
             SELECT 1 FROM punch_pair pp
             WHERE pp.superseded_by_pair_id IS NULL
               AND (pp.in_event_id = pe.id OR pp.out_event_id = pe.id)
           )
         ) ORDER BY pe.punched_at) AS punches
  FROM punch_event pe JOIN subject s ON s.person_id = pe.person_id
  WHERE COALESCE(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
    BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY 1
), pairs AS (
  SELECT pp.entry_date,
         jsonb_agg(jsonb_build_object(
           'in_local_at', to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI:SS'),
           'out_local_at', to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI:SS'),
           'duration_seconds', pp.duration_seconds,
           'pairing_method', pp.pairing_method,
           'confidence', pp.confidence,
           'origin', pp.origin,
           'held', pp.held_by_item_id IS NOT NULL,
           'effective', pp.held_by_item_id IS NULL AND pp.employment_contract_id IS NOT NULL
         ) ORDER BY pp.in_at) AS pair_rows
  FROM punch_pair pp JOIN subject s ON s.person_id = pp.person_id
  WHERE pp.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
    AND pp.superseded_by_pair_id IS NULL
  GROUP BY pp.entry_date
), records AS (
  SELECT ar.entry_date,
         jsonb_agg(jsonb_build_object(
           'device_seconds', ar.device_seconds,
           'payable_seconds', ar.payable_seconds,
           'source', ar.source_flag,
           'out_of_roster', ar.out_of_roster,
           'voided_by_reattribution', COALESCE(ar.voided_by_reattribution, false)
         ) ORDER BY ar.created_at) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution, false)) AS record_rows,
         count(*) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution, false))::int AS record_count,
         COALESCE(sum(ar.device_seconds) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution, false)), 0)::int AS device_seconds,
         COALESCE(sum(ar.payable_seconds) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution, false)), 0)::int AS payable_seconds
  FROM attendance_record ar JOIN subject s ON s.person_id = ar.person_id
  WHERE ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY ar.entry_date
), classes AS (
  SELECT dc.entry_date,
         count(*)::int AS row_count,
         jsonb_agg(DISTINCT dc.roster_day_kind) FILTER (WHERE dc.roster_day_kind IS NOT NULL) AS roster_day_kinds,
         COALESCE(sum(dc.roster_seconds), 0)::int AS roster_seconds,
         COALESCE(sum(dc.actual_seconds), 0)::int AS actual_seconds,
         COALESCE(sum(dc.basic_seconds), 0)::int AS basic_seconds,
         COALESCE(sum(dc.overtime_seconds), 0)::int AS overtime_seconds,
         COALESCE(sum(dc.authorised_overtime_seconds), 0)::int AS authorised_overtime_seconds,
         COALESCE(sum(dc.unauthorised_overtime_seconds), 0)::int AS unauthorised_overtime_seconds,
         COALESCE(sum(dc.rest_day_seconds), 0)::int AS rest_day_seconds,
         COALESCE(sum(dc.holiday_seconds), 0)::int AS holiday_seconds,
         min(dc.classifier_version)::int AS min_classifier_version,
         max(dc.classifier_version)::int AS max_classifier_version,
         max(dc.computed_at) AS last_computed_at
  FROM day_classification dc JOIN subject s ON s.person_id = dc.person_id
  WHERE dc.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY dc.entry_date
), leave_rows AS (
  SELECT d.entry_date,
         jsonb_agg(jsonb_build_object(
           'type_code', lt.code,
           'status', lr.status,
           'request_from', lr.from_date,
           'request_to', lr.to_date,
           'requested_days', lr.days,
           'tier_applied', lr.tier_applied
         ) ORDER BY lr.from_date) AS requests
  FROM days d
  JOIN leave_request lr ON d.entry_date BETWEEN lr.from_date AND lr.to_date
  JOIN subject s ON s.person_id = lr.person_id
  JOIN leave_type lt ON lt.id = lr.leave_type_id
  WHERE lr.from_date <= DATE '2026-07-31' AND lr.to_date >= DATE '2026-07-01'
  GROUP BY d.entry_date
), sheets AS (
  SELECT a.entry_date,
         jsonb_agg(DISTINCT jsonb_build_object(
           'daily_sheet_status', a.daily_sheet_status,
           'instance_state', a.instance_state,
           'current_station', a.current_station_name_ar,
           'structural_reason', a.structural_reason
         )) AS approval_rows
  FROM attendance_day_approval a JOIN subject s ON s.person_id = a.person_id
  WHERE a.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY a.entry_date
), queue_rows AS (
  SELECT CASE
           WHEN q.subject_ref->>'entry_date' ~ '^2026-07-[0-9]{2}$' THEN (q.subject_ref->>'entry_date')::date
           WHEN pe.id IS NOT NULL THEN COALESCE(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
           ELSE NULL
         END AS entry_date,
         jsonb_build_object(
           'kind', q.kind,
           'severity', q.severity,
           'status', q.status,
           'resolution_kind', q.resolution_kind,
           'blocks_close', q.blocks_close,
           'unauthorised_seconds', NULLIF(q.evidence->>'unauthorised_seconds', '')::int,
           'policy', q.evidence->>'policy',
           'policy_note', q.evidence->>'policy_note'
         ) AS item
  FROM review_queue_item q
  LEFT JOIN punch_event pe ON pe.id = q.subject_ref->>'punch_event_id' AND pe.raw_badge = 'PHO-E20'
  WHERE q.period = '2026-07'
    AND (q.person_id IN (SELECT person_id FROM subject) OR pe.id IS NOT NULL)
), queue_by_day AS (
  SELECT entry_date, jsonb_agg(item ORDER BY item->>'kind') AS items
  FROM queue_rows
  WHERE entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY entry_date
), month_queue AS (
  SELECT jsonb_agg(item ORDER BY item->>'kind') AS items
  FROM queue_rows WHERE entry_date IS NULL
)
SELECT jsonb_build_object(
  'build_commit', '5faacc3e6f0d9153f991ae3331cb99560105f2ea',
  'database', current_database(),
  'subject_alias', 'E20',
  'month', '2026-07',
  'source', 'read-only current tables: punch_event, punch_pair, attendance_record, day_classification, leave_request, attendance_day_approval, review_queue_item',
  'current_classifier_version', public.classifier_version(),
  'month_review_items', COALESCE((SELECT items FROM month_queue), '[]'::jsonb),
  'days', (
    SELECT jsonb_agg(jsonb_build_object(
      'date', d.entry_date,
      'raw_punches', COALESCE(r.punches, '[]'::jsonb),
      'pairs', COALESCE(p.pair_rows, '[]'::jsonb),
      'attendance_record_count', COALESCE(a.record_count, 0),
      'attendance_records', COALESCE(a.record_rows, '[]'::jsonb),
      'device_seconds', COALESCE(a.device_seconds, 0),
      'attendance_record_payable_seconds', COALESCE(a.payable_seconds, 0),
      'classification', CASE WHEN c.entry_date IS NULL THEN NULL ELSE jsonb_build_object(
        'row_count', c.row_count,
        'roster_day_kinds', COALESCE(c.roster_day_kinds, '[]'::jsonb),
        'roster_seconds', c.roster_seconds,
        'actual_seconds', c.actual_seconds,
        'basic_seconds', c.basic_seconds,
        'overtime_seconds', c.overtime_seconds,
        'authorised_overtime_seconds', c.authorised_overtime_seconds,
        'unauthorised_overtime_seconds', c.unauthorised_overtime_seconds,
        'rest_day_seconds', c.rest_day_seconds,
        'holiday_seconds', c.holiday_seconds,
        'min_classifier_version', c.min_classifier_version,
        'max_classifier_version', c.max_classifier_version,
        'last_computed_at', c.last_computed_at
      ) END,
      'approved_leave_requests', COALESCE(l.requests, '[]'::jsonb),
      'sheet_approval', COALESCE(sh.approval_rows, '[]'::jsonb),
      'review_items', COALESCE(q.items, '[]'::jsonb)
    ) ORDER BY d.entry_date)
    FROM days d
    LEFT JOIN raw r USING (entry_date)
    LEFT JOIN pairs p USING (entry_date)
    LEFT JOIN records a USING (entry_date)
    LEFT JOIN classes c USING (entry_date)
    LEFT JOIN leave_rows l USING (entry_date)
    LEFT JOIN sheets sh USING (entry_date)
    LEFT JOIN queue_by_day q USING (entry_date)
  )
)::text;
ROLLBACK;
