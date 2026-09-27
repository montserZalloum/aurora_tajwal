SELECT jsonb_pretty(jsonb_build_object(
  'legal_entity_gate_column', (
    SELECT jsonb_agg(jsonb_build_object('column', column_name, 'type', data_type))
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='legal_entity'
      AND column_name ILIKE '%ot_authorization%'
  ),
  'person_ss_columns', (
    SELECT jsonb_agg(jsonb_build_object('column', column_name, 'type', data_type))
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='person'
      AND column_name IN ('id','name_ar','ss_enrolled','ss_registered_wage','ss_enrolled_from')
  ),
  'contract_columns', (
    SELECT jsonb_agg(column_name ORDER BY ordinal_position)
    FROM information_schema.columns WHERE table_schema='public' AND table_name='employment_contract'
  ),
  'department', (
    SELECT jsonb_agg(jsonb_build_object('code',d.code,'id',d.id,'site_code',s.code))
    FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='QA-PHX-D1'
  ),
  'periods', (
    SELECT jsonb_agg(jsonb_build_object('id',ap.id,'month',ap.year_month,'status',ap.status,'proposed_by',ap.proposed_by,'approved_by',ap.approved_by,'snapshot_run_id',ap.snapshot_run_id))
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'runs', (
    SELECT jsonb_agg(jsonb_build_object('id',pr.id,'version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'started_at',pr.started_at,'period',ap.year_month) ORDER BY pr.started_at)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'canonical_people', (
    SELECT jsonb_agg(jsonb_build_object('alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,
      'id',p.id,'ss_enrolled',p.ss_enrolled,'ss_registered_wage',to_jsonb(p)->>'ss_registered_wage','ss_enrolled_from',to_jsonb(p)->>'ss_enrolled_from', 'created_at',p.created_at))
    FROM person p WHERE p.name_ar LIKE '%QA-E0%'
  ),
  'gate', (SELECT jsonb_agg(jsonb_build_object('ot_authorization_gate_from',to_jsonb(le)->'ot_authorization_gate_from')) FROM legal_entity le)
));
