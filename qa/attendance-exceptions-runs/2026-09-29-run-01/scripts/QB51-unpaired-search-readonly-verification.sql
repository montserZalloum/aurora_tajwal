SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.punched_at),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,pe.id event_id,b.source_file_name batch,
      pe.source_row_no,pe.punched_at,pe.punch_state,pe.cleaning_state,
      CASE WHEN pp.id IS NULL THEN false ELSE true END paired
    FROM punch_event pe JOIN import_batch b ON b.id=pe.import_batch_id
    JOIN person p ON p.id=pe.person_id
    LEFT JOIN punch_pair pp ON pp.in_event_id=pe.id OR pp.out_event_id=pe.id
    WHERE b.source_file_name IN ('QP1-batch-1-july.xlsx','QP1-batch-2-derived-june.xlsx')
      AND p.name_ar LIKE '%QP1-E0%'
  ) x;
