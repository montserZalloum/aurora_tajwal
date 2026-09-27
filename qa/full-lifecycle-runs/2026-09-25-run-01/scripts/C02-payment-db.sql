SELECT jsonb_pretty(jsonb_build_object(
  'runs', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'rule_set_version',pr.rule_set_version,'input_snapshot_id',pr.input_snapshot_id,'snapshot_row_counts',pis.row_counts) ORDER BY pr.started_at),'[]'::jsonb)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id LEFT JOIN payroll_input_snapshot pis ON pis.id=pr.input_snapshot_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'payment_slips', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,
      'person_id',p.id,'payslip_id',ps.id,'contract_id',ps.employment_contract_id,'status',ps.status,'halt_reason',ps.halt_reason,'period',trim(ps.period_ref),
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'trace_id',ps.trace_id,
      'lines',(SELECT COALESCE(jsonb_agg(jsonb_build_object('line_type',pl.line_type,'hour_class',pl.hour_class,'quantity_seconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unit_rate',pl.unit_rate::text,'exact_amount',pl.exact_amount::text,'amount',pl.amount::text,'truncated_4dp',pl.amount=trunc(pl.exact_amount,4),'payable',pl.payable,'rule_id',pl.rule_id,'rule_set_id',pl.rule_set_id,'rule_set_version',pl.rule_set_version,'trace_id',pl.trace_id) ORDER BY pl.sequence),'[]'::jsonb) FROM payslip_line pl WHERE pl.payslip_id=ps.id)
    ) ORDER BY p.name_ar),'[]'::jsonb)
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment'
  ),
  'ss_assessments', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('alias',CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,
      'covered',sa.covered,'coverage_basis',sa.coverage_basis,'aggregated_days',sa.aggregated_days,'pot',sa.pot::text,'employee_share',sa.employee_share::text,'employer_share',sa.employer_share::text,'pot_warning',sa.pot_warning,'trace_id',sa.trace_id,'payroll_run_id',sa.payroll_run_id) ORDER BY p.name_ar),'[]'::jsonb)
    FROM ss_assessment sa JOIN person p ON p.id=sa.person_id WHERE sa.year_month='2026-07' AND p.name_ar LIKE '%QA-E0%'
  ),
  'payroll_traces', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('trace_id',rt.id,'subject_kind',rt.subject_ref->>'kind','produced_value',rt.produced_value,'steps',rt.steps) ORDER BY rt.computed_at),'[]'::jsonb)
    FROM resolution_trace rt WHERE rt.id IN (
      SELECT DISTINCT pl.trace_id FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
      WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment' AND pl.trace_id IS NOT NULL
      UNION SELECT DISTINCT ps.trace_id FROM payslip ps JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
      WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment' AND ps.trace_id IS NOT NULL
      UNION SELECT DISTINCT sa.trace_id FROM ss_assessment sa JOIN person p ON p.id=sa.person_id WHERE sa.year_month='2026-07' AND p.name_ar LIKE '%QA-E0%' AND sa.trace_id IS NOT NULL
    )
  )
));
