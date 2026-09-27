-- W2-6: a fixed payslip statement can be requested for one commercial contract,
-- while a period-only request keeps all in-scope package lines visible per contract.
CREATE OR REPLACE VIEW rm_fixed_payslip_statement AS
SELECT current.legal_entity_id,
       current.client_id,
       current.site_id,
       current.department_id,
       current.work_package_id,
       current.payslip_id,
       ps.person_id,
       p.master_job_number,
       p.name_ar AS person_name_ar,
       current.period_ref,
       current.payroll_run_id,
       current.version_kind,
       pl.line_type,
       COALESCE(sc.name_ar, pl.line_type) AS line_label_ar,
       pl.amount AS line_amount,
       current.gross,
       current.deductions,
       current.net,
       COALESCE(pl.trace_id, ps.trace_id) AS trace_id,
       wp.commercial_contract_id
  FROM rm_payslip current
  JOIN payslip ps
    ON ps.id = current.payslip_id AND ps.legal_entity_id = current.legal_entity_id
  JOIN payslip_line pl
    ON pl.payslip_id = ps.id AND pl.legal_entity_id = current.legal_entity_id
  LEFT JOIN person p ON p.id = ps.person_id AND p.legal_entity_id = ps.legal_entity_id
  LEFT JOIN settlement_category sc ON sc.id = pl.settlement_category_id
  LEFT JOIN work_package wp
    ON wp.id = current.work_package_id
   AND wp.legal_entity_id = current.legal_entity_id;

COMMENT ON VIEW rm_fixed_payslip_statement IS
  'Phase 8 fixed statement projection uses the current payslip version; header amounts repeat at payslip-line grain and are non-summable (R-10, R-11, A-18, PD-39). Appends the work package commercial contract id for per-contract statements; package identity resolves independently of validity dates (W2-5, W2-6).';
