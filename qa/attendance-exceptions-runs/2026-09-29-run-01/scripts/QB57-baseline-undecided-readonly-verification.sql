SELECT json_build_object(
  'choices',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.id),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,r.id,r.kind,r.status,r.blocks_close,r.subject_ref
    FROM review_queue_item r JOIN person p ON p.id=r.person_id
    WHERE p.name_ar LIKE '%QP1-E0%' AND r.kind='midnight_ph_choice') x)
);
