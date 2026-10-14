BEGIN READ ONLY;
SELECT json_build_object(
  'database', current_database(),
  'rows', coalesce(json_agg(json_build_object(
    'alias', 'E04',
    'date', q.subject_ref->>'entry_date',
    'kind', q.kind,
    'status', q.status,
    'resolution', q.resolution_kind
  ) ORDER BY q.evidence->>'entry_date'), '[]'::json)
)::text
FROM review_queue_item q
JOIN person p ON p.id = q.person_id
WHERE q.kind = 'over_24h_person_day'
  AND q.subject_ref->>'entry_date' IN ('2026-07-22', '2026-07-28', '2026-07-30')
  AND p.name_ar ~ 'E04';
ROLLBACK;
