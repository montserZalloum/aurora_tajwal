BEGIN READ ONLY;
WITH batches AS (
  SELECT id, source_file_name FROM public.import_batch
  WHERE source_file_name IN ('QP1-batch-1-july.xlsx', 'QP1-batch-2-derived-june.xlsx')
), mapped_event AS (
  SELECT pe.id, pe.source_row_no, pe.import_batch_id, b.source_file_name,
         pe.cleaning_state, pe.resolution_status, pe.resolution_reason,
         COALESCE(substring(person_actual.name_ar from 'QP1-E0[1-6]'),
                  substring(person_badge.name_ar from 'QP1-E0[1-6]'),
                  CASE WHEN pe.resolution_reason = 'unknown_badge' THEN 'QP1-E05' ELSE 'UNRESOLVED' END) AS alias
  FROM public.punch_event pe JOIN batches b ON b.id=pe.import_batch_id
  LEFT JOIN public.person person_actual ON person_actual.id=pe.person_id
  LEFT JOIN LATERAL (
    SELECT pi.person_id FROM public.person_identifier pi
    WHERE pi.kind='client_badge' AND pi.value=pe.raw_badge
      AND pi.scope_device_serial=pe.device_serial
      AND pe.punched_at::date >= pi.valid_from
      AND (pi.valid_to IS NULL OR pe.punched_at::date <= pi.valid_to)
    ORDER BY pi.valid_from DESC LIMIT 1
  ) badge_map ON true
  LEFT JOIN public.person person_badge ON person_badge.id=badge_map.person_id
), event_counts AS (
  SELECT alias, source_file_name, cleaning_state, resolution_status,
         count(*) AS event_count
  FROM mapped_event GROUP BY 1,2,3,4
), pair_detail AS (
  SELECT COALESCE(mi.alias, substring(p.name_ar from 'QP1-E0[1-6]'), 'UNRESOLVED') AS alias,
         b.source_file_name AS pair_batch, pp.entry_date, pp.duration_seconds,
         pp.pairing_method, pp.confidence,
         pin.source_row_no AS in_compact_row, pin.cleaning_state AS in_cleaning_state,
         pout.source_row_no AS out_compact_row, pout.cleaning_state AS out_cleaning_state,
         bin.source_file_name AS in_batch, bout.source_file_name AS out_batch
  FROM public.punch_pair pp JOIN batches b ON b.id=pp.import_batch_id
  LEFT JOIN mapped_event mi ON mi.id=pp.in_event_id
  LEFT JOIN public.person p ON p.id=pp.person_id
  LEFT JOIN public.punch_event pin ON pin.id=pp.in_event_id
  LEFT JOIN public.punch_event pout ON pout.id=pp.out_event_id
  LEFT JOIN batches bin ON bin.id=pin.import_batch_id
  LEFT JOIN batches bout ON bout.id=pout.import_batch_id
), queue_counts AS (
  SELECT substring(p.name_ar from 'QP1-E0[1-6]') AS alias,
         r.kind, r.status, count(*) AS item_count
  FROM public.review_queue_item r JOIN public.person p ON p.id=r.person_id
  WHERE p.name_ar LIKE '%QP1-E04%' OR p.name_ar LIKE '%QP1-E06%'
  GROUP BY 1,2,3
)
SELECT json_build_object(
  'events', (SELECT COALESCE(json_agg(row_to_json(event_counts) ORDER BY alias,source_file_name,cleaning_state), '[]'::json) FROM event_counts),
  'pairs', (SELECT COALESCE(json_agg(row_to_json(pair_detail) ORDER BY alias,entry_date,in_compact_row), '[]'::json)
            FROM pair_detail WHERE alias IN ('QP1-E04','QP1-E06')),
  'queue', (SELECT COALESCE(json_agg(row_to_json(queue_counts) ORDER BY alias,kind), '[]'::json) FROM queue_counts)
);
ROLLBACK;
