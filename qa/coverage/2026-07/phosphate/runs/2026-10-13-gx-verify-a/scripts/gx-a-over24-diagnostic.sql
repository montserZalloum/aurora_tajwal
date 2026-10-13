BEGIN READ ONLY;
SELECT json_build_object(
  'database', current_database(),
  'rows', coalesce(json_agg(json_build_object(
    'alias', substring(p.name_ar from '(E[0-9]{2})'),
    'kind', q.kind,
    'status', q.status,
    'resolution', q.resolution_kind,
    'evidenceKeys', (SELECT json_agg(k) FROM jsonb_object_keys(q.evidence) k),
    'entryDate', q.evidence->>'entry_date',
    'workDate', q.evidence->>'work_date',
    'date', q.evidence->>'date',
    'subjectKeys', (SELECT json_agg(k) FROM jsonb_object_keys(q.subject_ref) k)
  ) ORDER BY q.created_at), '[]'::json)
)::text
FROM review_queue_item q
JOIN person p ON p.id = q.person_id
WHERE q.kind = 'over_24h_person_day'
  AND p.name_ar ~ 'E04';
ROLLBACK;
