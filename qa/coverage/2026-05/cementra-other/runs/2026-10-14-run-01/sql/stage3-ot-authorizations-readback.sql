SELECT json_build_object(
  'database', current_database(),
  'count', count(*),
  'authorisedCount', count(*) FILTER (WHERE oa.status='authorised'),
  'hours', COALESCE(sum(oa.hours_ceiling),0)::text,
  'requesters', COALESCE(json_agg(DISTINCT requester.login), '[]'::json),
  'authorizers', COALESCE(json_agg(DISTINCT authorizer.login), '[]'::json),
  'documents', count(*) FILTER (WHERE oa.document_key IS NOT NULL),
  'rows', COALESCE(json_agg(json_build_object(
    'id', oa.id,
    'personId', oa.scope_ref,
    'fromDate', oa.from_date::text,
    'toDate', oa.to_date::text,
    'hours', oa.hours_ceiling::text,
    'status', oa.status,
    'requester', requester.login,
    'authorizer', authorizer.login,
    'hasDocument', oa.document_key IS NOT NULL
  ) ORDER BY oa.from_date, oa.scope_ref), '[]'::json)
)::text
FROM overtime_authorization oa
JOIN reason_code rc ON rc.id=oa.reason_code_id
LEFT JOIN user_account requester ON requester.id=oa.requested_by
LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by
WHERE oa.scope_kind='person_day'
  AND oa.from_date>=DATE '2026-05-01'
  AND oa.from_date<DATE '2026-06-01'
  AND rc.name_ar='تفويض OT-AUTH — Cementra Other May 2026 QA'
  AND rc.retired_at IS NULL;
