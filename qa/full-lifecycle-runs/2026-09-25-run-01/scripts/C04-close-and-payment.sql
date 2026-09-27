SELECT jsonb_pretty(jsonb_build_object(
  'period', (
    SELECT jsonb_agg(jsonb_build_object('status', ap.status, 'proposed_by_present', ap.proposed_by IS NOT NULL, 'approved_by_present', ap.approved_by IS NOT NULL, 'snapshot_run_id_present', ap.snapshot_run_id IS NOT NULL))
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'runs', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('version_kind', pr.version_kind, 'sequence', pr.sequence, 'status', pr.status, 'frozen', pr.frozen, 'started_at', pr.started_at, 'finished_at', pr.finished_at) ORDER BY pr.sequence), '[]'::jsonb)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'slips', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END, 'status', ps.status, 'halt_reason', ps.halt_reason) ORDER BY p.name_ar), '[]'::jsonb)
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment'
  ),
  'override_count', (
    SELECT count(*) FROM "override" o JOIN accounting_period ap ON ap.id=o.accounting_period_ref JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND o.subject_ref->>'kind'='accounting_period'
  ),
  'override_notes', (
    SELECT COALESCE(jsonb_agg(o.note ORDER BY o.proposed_at), '[]'::jsonb)
    FROM "override" o JOIN accounting_period ap ON ap.id=o.accounting_period_ref JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND o.subject_ref->>'kind'='accounting_period'
  )
));
