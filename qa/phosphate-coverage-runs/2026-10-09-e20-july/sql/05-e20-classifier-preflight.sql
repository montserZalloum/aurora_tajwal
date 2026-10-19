-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only pre-UI check for E20's imported raw event pairs and current derived seconds.
-- Alias filter is the imported pseudo-badge PHO-E20; no employee names or identifiers are selected.
BEGIN READ ONLY;
WITH subject AS (
  SELECT DISTINCT person_id FROM punch_event
  WHERE raw_badge = 'PHO-E20' AND person_id IS NOT NULL
), days AS (
  SELECT d::date AS entry_date
  FROM generate_series(DATE '2026-07-01', DATE '2026-07-31', INTERVAL '1 day') d
), raw AS (
  SELECT COALESCE(entry_date_provisional, (punched_at AT TIME ZONE 'Asia/Amman')::date) AS entry_date,
         count(*)::int AS raw_punches
  FROM punch_event pe JOIN subject s ON s.person_id = pe.person_id
  WHERE COALESCE(entry_date_provisional, (punched_at AT TIME ZONE 'Asia/Amman')::date)
    BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY 1
), pairs AS (
  SELECT pp.entry_date,
         count(*) FILTER (WHERE pp.superseded_by_pair_id IS NULL)::int AS active_pairs,
         count(*) FILTER (WHERE pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL AND pp.employment_contract_id IS NOT NULL)::int AS effective_pairs,
         COALESCE(sum(pp.duration_seconds) FILTER (WHERE pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL AND pp.employment_contract_id IS NOT NULL),0)::int AS effective_pair_seconds
  FROM punch_pair pp JOIN subject s ON s.person_id=pp.person_id
  WHERE pp.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY pp.entry_date
), records AS (
  SELECT ar.entry_date,
         count(*) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution,false))::int AS active_records,
         COALESCE(sum(ar.device_seconds) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution,false)),0)::int AS device_seconds,
         COALESCE(sum(ar.payable_seconds) FILTER (WHERE NOT COALESCE(ar.voided_by_reattribution,false)),0)::int AS payable_seconds
  FROM attendance_record ar JOIN subject s ON s.person_id=ar.person_id
  WHERE ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY ar.entry_date
), classes AS (
  SELECT dc.entry_date,
         count(*)::int AS class_rows,
         min(dc.classifier_version) AS min_classifier_version,
         max(dc.classifier_version) AS max_classifier_version,
         max(dc.computed_at) AS last_computed_at,
         COALESCE(sum(dc.actual_seconds),0)::int AS actual_seconds,
         COALESCE(sum(dc.basic_seconds),0)::int AS basic_seconds,
         COALESCE(sum(dc.overtime_seconds),0)::int AS overtime_seconds,
         COALESCE(sum(dc.authorised_overtime_seconds),0)::int AS authorised_overtime_seconds,
         COALESCE(sum(dc.unauthorised_overtime_seconds),0)::int AS unauthorised_overtime_seconds
  FROM day_classification dc JOIN subject s ON s.person_id=dc.person_id
  WHERE dc.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  GROUP BY dc.entry_date
)
SELECT jsonb_build_object(
  'current_classifier_version', public.classifier_version(),
  'raw_punch_count', (SELECT count(*) FROM punch_event pe JOIN subject s ON s.person_id=pe.person_id WHERE COALESCE(pe.entry_date_provisional,(pe.punched_at AT TIME ZONE 'Asia/Amman')::date) BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'),
  'subject_link_count', (SELECT count(*) FROM subject),
  'days', (SELECT jsonb_agg(jsonb_build_object(
    'date',d.entry_date,
    'raw_punches',COALESCE(r.raw_punches,0),
    'active_pairs',COALESCE(p.active_pairs,0),
    'effective_pairs',COALESCE(p.effective_pairs,0),
    'effective_pair_seconds',COALESCE(p.effective_pair_seconds,0),
    'active_records',COALESCE(a.active_records,0),
    'device_seconds',COALESCE(a.device_seconds,0),
    'payable_seconds',COALESCE(a.payable_seconds,0),
    'class_rows',COALESCE(c.class_rows,0),
    'min_classifier_version',c.min_classifier_version,
    'max_classifier_version',c.max_classifier_version,
    'last_computed_at',c.last_computed_at,
    'classified_actual_seconds',COALESCE(c.actual_seconds,0),
    'classified_basic_seconds',COALESCE(c.basic_seconds,0),
    'classified_overtime_seconds',COALESCE(c.overtime_seconds,0),
    'authorised_overtime_seconds',COALESCE(c.authorised_overtime_seconds,0),
    'unauthorised_overtime_seconds',COALESCE(c.unauthorised_overtime_seconds,0)
  ) ORDER BY d.entry_date)
    FROM days d LEFT JOIN raw r USING(entry_date) LEFT JOIN pairs p USING(entry_date)
    LEFT JOIN records a USING(entry_date) LEFT JOIN classes c USING(entry_date))
)::text;
ROLLBACK;
