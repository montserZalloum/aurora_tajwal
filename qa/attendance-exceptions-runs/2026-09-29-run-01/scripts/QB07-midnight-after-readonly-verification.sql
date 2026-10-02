SELECT json_build_object(
    'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.holiday_seconds,c.midnight_split_source,c.midnight_split_applied FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E02%' AND c.entry_date='2026-06-16') x),
    'item',(SELECT row_to_json(x) FROM (SELECT r.kind,r.status,r.resolution_kind,r.resolved_at,r.evidence FROM review_queue_item r WHERE r.id='01M3Q29EYY9P9WW2M9AD2PDRYV') x)
  );
