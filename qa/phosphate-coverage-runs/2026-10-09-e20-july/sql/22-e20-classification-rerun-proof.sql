-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only cause/timing proof for current E20 July classification runs and requests.
-- Scope identifiers are used only in the filter and are not returned.
BEGIN READ ONLY;
WITH subject AS (
  SELECT DISTINCT person_id FROM punch_event
  WHERE raw_badge = 'PHO-E20' AND person_id IS NOT NULL
), scope_refs AS (
  SELECT person_id AS scope_ref FROM subject
  UNION
  SELECT DISTINCT employment_contract_id FROM attendance_record ar JOIN subject s ON s.person_id = ar.person_id
  WHERE employment_contract_id IS NOT NULL
  UNION
  SELECT DISTINCT department_id FROM attendance_record ar JOIN subject s ON s.person_id = ar.person_id
  WHERE department_id IS NOT NULL
  UNION
  SELECT DISTINCT site_id FROM attendance_record ar JOIN subject s ON s.person_id = ar.person_id
  WHERE site_id IS NOT NULL
)
SELECT jsonb_build_object(
  'build_commit', '5faacc3e6f0d9153f991ae3331cb99560105f2ea',
  'database', current_database(),
  'subject_alias', 'E20',
  'current_classifier_version', public.classifier_version(),
  'runs', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'scope_kind', cr.scope_kind,
      'period', cr.period,
      'trigger_kind', cr.trigger_kind,
      'status', cr.status,
      'record_count', cr.record_count,
      'changed_count', cr.changed_count,
      'unchanged_count', cr.unchanged_count,
      'halted_count', cr.halted_count,
      'locked_skipped', cr.locked_skipped,
      'client_final_skipped', cr.client_final_skipped,
      'started_at', cr.started_at,
      'finished_at', cr.finished_at
    ) ORDER BY cr.started_at)
    FROM classification_run cr
    WHERE cr.period = '2026-07' AND cr.scope_ref IN (SELECT scope_ref FROM scope_refs)
  ), '[]'::jsonb),
  'requests', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'scope_kind', r.scope_kind,
      'period', r.period,
      'status', r.status,
      'source_kind', r.source_kind,
      'attempts', r.attempts,
      'requested_at', r.requested_at,
      'started_at', r.started_at,
      'finished_at', r.finished_at,
      'last_error_code', r.last_error_code
    ) ORDER BY r.requested_at)
    FROM classification_request r
    WHERE r.period = '2026-07' AND r.scope_ref IN (SELECT scope_ref FROM scope_refs)
  ), '[]'::jsonb)
)::text;
ROLLBACK;
