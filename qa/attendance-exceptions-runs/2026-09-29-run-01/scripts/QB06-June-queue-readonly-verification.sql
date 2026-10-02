SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.kind),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, r.id, r.kind,r.status,r.blocks_close,
      r.subject_ref,r.evidence,r.detected_at
    FROM review_queue_item r JOIN person p ON p.id=r.person_id
    WHERE p.name_ar LIKE '%QP1-E0%' AND (
      r.subject_ref::text LIKE '%2026-06%' OR r.evidence::text LIKE '%2026-06%')
  ) x;
