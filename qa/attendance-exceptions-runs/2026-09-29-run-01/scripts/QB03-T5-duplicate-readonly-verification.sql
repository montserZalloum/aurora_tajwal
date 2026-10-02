WITH selected_batches AS (
  SELECT id, source_file_name, status, row_count, physical_rows, inserted_count,
         quarantined_count, source_kind, cleaning_report
  FROM public.import_batch
  WHERE source_file_name IN ('QP1-batch-1-july.xlsx', 'QP1-batch-2-derived-june.xlsx')
), cohort AS (
  SELECT id, substring(name_ar from 'QP1-E0[1-6]') AS alias
  FROM public.person WHERE name_ar LIKE '%QP1-E0%'
), event_counts AS (
  SELECT COALESCE(c.alias, 'UNRESOLVED') AS alias, b.source_file_name,
         pe.cleaning_state, pe.resolution_status, pe.resolution_reason,
         count(*) AS event_count, count(DISTINCT pe.raw_badge) AS distinct_badges
  FROM public.punch_event pe JOIN selected_batches b ON b.id=pe.import_batch_id
  LEFT JOIN cohort c ON c.id=pe.person_id
  GROUP BY 1,2,3,4,5
), pair_counts AS (
  SELECT COALESCE(c.alias, 'UNRESOLVED') AS alias, b.source_file_name,
         count(*) AS pair_count
  FROM public.punch_pair pp JOIN selected_batches b ON b.id=pp.import_batch_id
  LEFT JOIN cohort c ON c.id=pp.person_id
  GROUP BY 1,2
), queue_counts AS (
  SELECT COALESCE(c.alias, 'UNRESOLVED') AS alias, r.kind, r.status,
         count(*) AS item_count, count(*) FILTER (WHERE r.blocks_close) AS close_blocking_count
  FROM public.review_queue_item r LEFT JOIN cohort c ON c.id=r.person_id
  WHERE r.import_batch_id IN (SELECT id FROM selected_batches)
     OR r.person_id IN (SELECT id FROM cohort)
  GROUP BY 1,2,3
), day_counts AS (
  SELECT c.alias, ar.entry_date, count(*) AS record_count,
         sum(ar.device_seconds) AS device_seconds, sum(ar.payable_seconds) AS payable_seconds,
         string_agg(DISTINCT ar.status, ',') AS statuses
  FROM public.attendance_record ar JOIN cohort c ON c.id=ar.person_id
  WHERE ar.entry_date BETWEEN DATE '2026-06-01' AND DATE '2026-07-31'
  GROUP BY c.alias, ar.entry_date
)
SELECT json_build_object(
  'batches', (SELECT COALESCE(json_agg(json_build_object(
    'file', source_file_name, 'status', status, 'row_count', row_count,
    'physical_rows', physical_rows, 'inserted_count', inserted_count,
    'quarantined_count', quarantined_count, 'source_kind', source_kind,
    'report_totals', cleaning_report->'totals') ORDER BY source_file_name), '[]'::json)
    FROM selected_batches),
  'events', (SELECT COALESCE(json_agg(row_to_json(event_counts)), '[]'::json) FROM event_counts),
  'pairs', (SELECT COALESCE(json_agg(row_to_json(pair_counts)), '[]'::json) FROM pair_counts),
  'queue', (SELECT COALESCE(json_agg(row_to_json(queue_counts)), '[]'::json) FROM queue_counts),
  'days', (SELECT COALESCE(json_agg(row_to_json(day_counts) ORDER BY alias,entry_date), '[]'::json) FROM day_counts)
);
