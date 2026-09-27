SELECT jsonb_pretty(jsonb_build_object(
  'period', (
    SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'status', ap.status,
      'proposed_by_present', ap.proposed_by IS NOT NULL,
      'approved_by_present', ap.approved_by IS NOT NULL,
      'snapshot_run_id_present', ap.snapshot_run_id IS NOT NULL))
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'overrides', (
    SELECT jsonb_agg(jsonb_build_object('note', o.note, 'subject_ref', o.subject_ref) ORDER BY o.proposed_at)
    FROM "override" o JOIN accounting_period ap ON ap.id=o.accounting_period_ref JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND o.subject_ref->>'kind'='accounting_period'
  )
));
