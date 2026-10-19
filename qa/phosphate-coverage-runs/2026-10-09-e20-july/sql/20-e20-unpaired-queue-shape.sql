-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only schema keys and statuses for July unpaired-punch items; omits all values and identifiers.
BEGIN READ ONLY;
SELECT jsonb_build_object(
  'kind', q.kind,
  'status', q.status,
  'resolution_kind', q.resolution_kind,
  'period', q.period,
  'evidence_keys', COALESCE((SELECT jsonb_agg(key ORDER BY key) FROM jsonb_object_keys(q.evidence) AS key), '[]'::jsonb),
  'subject_ref_keys', COALESCE((SELECT jsonb_agg(key ORDER BY key) FROM jsonb_object_keys(q.subject_ref) AS key), '[]'::jsonb)
)::text
FROM review_queue_item q
WHERE q.kind = 'unpaired_punch' AND q.period = '2026-07'
ORDER BY q.status;
ROLLBACK;
