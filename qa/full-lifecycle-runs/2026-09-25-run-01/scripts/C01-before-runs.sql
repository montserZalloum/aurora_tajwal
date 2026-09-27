SELECT jsonb_pretty(jsonb_build_object(
  'department', (SELECT jsonb_build_object('id',d.id,'code',d.code) FROM department d WHERE d.code='QA-PHX-D1'),
  'period', (SELECT jsonb_agg(jsonb_build_object('id',ap.id,'month',ap.year_month,'status',ap.status)) FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'),
  'versions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',pr.id,'version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'started_at',pr.started_at) ORDER BY pr.started_at),'[]'::jsonb) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'),
  'contracts', (SELECT COALESCE(jsonb_agg(jsonb_build_object('alias',x.alias,'person_id',x.person_id,'ss_enrolled',x.ss_enrolled,'ss_registered_wage',x.ss_registered_wage,'ss_enrolled_from',x.ss_enrolled_from,'contract_id',x.contract_id,'pay_rate',x.pay_rate,'pay_rate_kind',x.pay_rate_kind,'attendance_type',x.attendance_type) ORDER BY x.alias),'[]'::jsonb) FROM (
    SELECT DISTINCT ON (CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END)
      CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END AS alias,
      p.id AS person_id,p.ss_enrolled,p.ss_registered_wage,p.ss_enrolled_from,ec.id AS contract_id,ec.pay_rate,ec.pay_rate_kind,ec.attendance_type,p.created_at
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id JOIN department d ON d.id=ec.department_id
    WHERE d.code='QA-PHX-D1' AND p.name_ar LIKE '%QA-E0%' AND ec.is_primary=true
      AND ec.effective_from <= DATE '2026-07-31' AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')
    ORDER BY CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,p.created_at
  ) x),
  'ot_authorization_gate_from', (SELECT to_jsonb(le)->'ot_authorization_gate_from' FROM legal_entity le LIMIT 1)
));
