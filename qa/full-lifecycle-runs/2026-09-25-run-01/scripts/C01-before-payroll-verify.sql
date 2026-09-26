SELECT jsonb_pretty(jsonb_build_object(
  'period', (
    SELECT jsonb_agg(jsonb_build_object('id',ap.id,'month',ap.year_month,'status',ap.status,'proposed_by',ap.proposed_by,'approved_by',ap.approved_by,'snapshot_run_id',ap.snapshot_run_id))
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'existing_versions', (
    SELECT jsonb_agg(jsonb_build_object('id',pr.id,'version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'started_at',pr.started_at) ORDER BY pr.started_at)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'contracts', (
    SELECT jsonb_agg(jsonb_build_object(
      'alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,
      'person_id',p.id,'person_status',p.status,'ss_enrolled',p.ss_enrolled,'ss_registered_wage',p.ss_registered_wage,'ss_enrolled_from',p.ss_enrolled_from,
      'contract_id',ec.id,'attendance_type',ec.attendance_type,'pay_rate_kind',ec.pay_rate_kind,'pay_rate',ec.pay_rate,'effective_from',ec.effective_from,'effective_to',ec.effective_to,'primary',ec.is_primary,'contract_status',ec.status
    ) ORDER BY ec.created_at)
    FROM employment_contract ec
      JOIN person p ON p.id=ec.person_id
      JOIN department d ON d.id=ec.department_id
    WHERE d.code='QA-PHX-D1' AND ec.effective_from <= DATE '2026-07-31'
      AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')
      AND p.name_ar LIKE '%QA-E0%'
  ),
  'period_window', jsonb_build_object('from','2026-07','to','2026-09','contains_july',true),
  'ot_gate', (SELECT to_jsonb(le)->'ot_authorization_gate_from' FROM legal_entity le LIMIT 1)
));
