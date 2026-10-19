-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only keys and statuses for E20 review items; deliberately omit item/person identifiers and free text.
BEGIN READ ONLY;
WITH subject AS (
  SELECT DISTINCT person_id FROM punch_event
  WHERE raw_badge = 'PHO-E20' AND person_id IS NOT NULL
)
SELECT jsonb_build_object(
  'kind', q.kind,
  'severity', q.severity,
  'status', q.status,
  'resolution_kind', q.resolution_kind,
  'blocks_close', q.blocks_close,
  'evidence_keys', COALESCE((SELECT jsonb_agg(key ORDER BY key) FROM jsonb_object_keys(q.evidence) AS key), '[]'::jsonb),
  'subject_ref_keys', COALESCE((SELECT jsonb_agg(key ORDER BY key) FROM jsonb_object_keys(q.subject_ref) AS key), '[]'::jsonb),
  'resolution_ref_keys', COALESCE((SELECT jsonb_agg(key ORDER BY key) FROM jsonb_object_keys(q.resolution_ref) AS key), '[]'::jsonb)
)::text
FROM review_queue_item q
JOIN subject s ON s.person_id = q.person_id
WHERE q.period = '2026-07'
ORDER BY q.kind, q.status;
ROLLBACK;
