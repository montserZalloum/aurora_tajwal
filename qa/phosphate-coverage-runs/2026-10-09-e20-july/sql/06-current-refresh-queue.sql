-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only status for the E20 department-month reprice request created by migration 1185.
-- Scope references are joined in SQL and never returned.
BEGIN READ ONLY;
WITH subject AS (
  SELECT DISTINCT person_id FROM punch_event WHERE raw_badge='PHO-E20' AND person_id IS NOT NULL
), target_scopes AS (
  SELECT DISTINCT 'department'::text AS scope_kind, ar.department_id AS scope_ref
  FROM attendance_record ar JOIN subject s ON s.person_id=ar.person_id
  WHERE ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND ar.department_id IS NOT NULL
  UNION
  SELECT DISTINCT 'contract'::text, ar.employment_contract_id
  FROM attendance_record ar JOIN subject s ON s.person_id=ar.person_id
  WHERE ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND ar.department_id IS NULL
), rows AS (
  SELECT cr.scope_kind, cr.period::text AS period, cr.source_kind, cr.status,
         cr.attempts, (cr.run_id IS NOT NULL) AS has_run,
         r.status AS run_status, r.record_count, r.changed_count, r.halted_count,
         r.finished_at
  FROM classification_request cr
  JOIN target_scopes ts ON ts.scope_kind=cr.scope_kind AND ts.scope_ref=cr.scope_ref
  LEFT JOIN classification_run r ON r.id=cr.run_id
  WHERE cr.period::text='2026-07'
)
SELECT jsonb_build_object(
  'requests', COALESCE((SELECT jsonb_agg(to_jsonb(rows) ORDER BY source_kind,status,scope_kind) FROM rows),'[]'::jsonb),
  'counts_by_state', COALESCE((SELECT jsonb_agg(jsonb_build_object('source_kind',source_kind,'status',status,'count',n) ORDER BY source_kind,status)
    FROM (SELECT source_kind,status,count(*)::int n FROM rows GROUP BY source_kind,status) q),'[]'::jsonb)
)::text;
ROLLBACK;
