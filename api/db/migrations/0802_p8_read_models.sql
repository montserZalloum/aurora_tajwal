-- 0802 · Final Phase 8 reporting read models (R-10, R-11; PD-33, PD-39).
-- P8_READ_MODEL_COLUMNS in the semantic-field seed is the exact view-column contract.

CREATE VIEW rm_person AS
SELECT p.legal_entity_id,
       c.client_id,
       c.site_id,
       c.department_id,
       c.work_package_id,
       p.id AS person_id,
       p.master_job_number,
       p.name_ar,
       n.code AS nationality_code,
       p.gender,
       p.status,
       COALESCE(tags.tags, '') AS tags,
       p.hire_date,
       p.national_id,
       p.passport_no,
       p.birth_date,
       p.ss_registered_wage,
       profile.iban,
       profile.wallet_phone
  FROM person p
  CROSS JOIN LATERAL (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Amman')::date AS as_of
  ) report_clock
  LEFT JOIN nationality n ON n.id = p.nationality_id
  LEFT JOIN LATERAL (
    SELECT ec.site_id,
           COALESCE(wp.client_id, s.client_id) AS client_id,
           ec.department_id,
           ec.work_package_id
      FROM employment_contract ec
      LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ec.legal_entity_id
      LEFT JOIN work_package wp
        ON wp.id = ec.work_package_id
       AND wp.legal_entity_id = ec.legal_entity_id
     WHERE ec.person_id = p.id
       AND ec.legal_entity_id = p.legal_entity_id
       AND ec.is_primary
       AND ec.effective_from <= report_clock.as_of
       AND (ec.effective_to IS NULL OR report_clock.as_of < ec.effective_to)
     ORDER BY ec.effective_from DESC, ec.id
     LIMIT 1
  ) c ON TRUE
  LEFT JOIN LATERAL (
    SELECT string_agg(t.code, ',' ORDER BY t.code) AS tags
      FROM tag_membership tm
      JOIN tag t ON t.id = tm.tag_id
     WHERE tm.subject_kind = 'person'
       AND tm.subject_ref = p.id
       AND tm.valid_from <= report_clock.as_of
       AND (tm.valid_to IS NULL OR report_clock.as_of < tm.valid_to)
       AND t.retired_at IS NULL
  ) tags ON TRUE
  LEFT JOIN LATERAL (
    SELECT dp.iban, dp.wallet_phone
     FROM person_disbursement_profile dp
     WHERE dp.person_id = p.id
       AND dp.valid_from <= report_clock.as_of
       AND (dp.valid_to IS NULL OR report_clock.as_of < dp.valid_to)
     ORDER BY dp.valid_from DESC, dp.id
     LIMIT 1
  ) profile ON TRUE;
COMMENT ON VIEW rm_person IS 'Phase 8 semantic read model; contract, tag, and profile dates resolve as of the Amman report date; the work-package id resolves its own client (R-10, PD-33, PD-39).';

CREATE VIEW rm_employment_contract AS
SELECT ec.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       ec.site_id,
       ec.department_id,
       ec.work_package_id,
       s.name_ar AS site_name_ar,
       cl.name_ar AS client_name_ar,
       d.name_ar AS department_name_ar,
       jt.name_ar AS job_title_name_ar,
       g.code AS grade_code,
       ec.attendance_type,
       ec.overtime_eligible,
       ec.pay_rate,
       ec.billing_rate,
       ec.person_id,
       ec.id AS employment_contract_id
  FROM employment_contract ec
  LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ec.legal_entity_id
  LEFT JOIN department d ON d.id = ec.department_id AND d.legal_entity_id = ec.legal_entity_id
  LEFT JOIN job_title jt ON jt.id = ec.job_title_id
  LEFT JOIN grade g ON g.id = ec.grade_id
  LEFT JOIN work_package wp
    ON wp.id = ec.work_package_id
   AND wp.legal_entity_id = ec.legal_entity_id
  LEFT JOIN client cl ON cl.id = COALESCE(wp.client_id, s.client_id)
   AND cl.legal_entity_id = ec.legal_entity_id;
COMMENT ON VIEW rm_employment_contract IS 'Phase 8 semantic read model; the work-package id resolves to its own client independent of package validity dates (R-10).';

CREATE VIEW rm_attendance_day AS
SELECT a.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       a.site_id,
       a.department_id,
       a.work_package_id,
       p.master_job_number,
       p.name_ar AS person_name_ar,
       s.name_ar AS site_name_ar,
       d.name_ar AS department_name_ar,
       COALESCE(dc.basic_seconds, a.payable_seconds, 0)::integer AS basic_seconds,
       COALESCE(dc.overtime_seconds, 0)::integer AS overtime_seconds,
       COALESCE(dc.rest_day_seconds, 0)::integer AS rest_day_seconds,
       COALESCE(dc.holiday_seconds, 0)::integer AS holiday_seconds,
       COALESCE(a.payable_seconds, 0)::integer AS total_seconds,
       a.entry_date
  FROM attendance_record a
  LEFT JOIN person p ON p.id = a.person_id AND p.legal_entity_id = a.legal_entity_id
  LEFT JOIN site s ON s.id = a.site_id AND s.legal_entity_id = a.legal_entity_id
  LEFT JOIN department d ON d.id = a.department_id AND d.legal_entity_id = a.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = a.work_package_id
   AND wp.legal_entity_id = a.legal_entity_id
  LEFT JOIN day_classification dc
    ON dc.attendance_record_id = a.id
   AND dc.legal_entity_id = a.legal_entity_id
   AND dc.computed_at = (
     SELECT max(dc2.computed_at)
       FROM day_classification dc2
      WHERE dc2.attendance_record_id = a.id
         AND dc2.legal_entity_id = a.legal_entity_id
   );
COMMENT ON VIEW rm_attendance_day IS 'Phase 8 attendance-day projection; stored attendance scope is retained and classification is the latest persisted row; the work-package id resolves its own client (R-10).';

CREATE VIEW rm_classified_day AS
SELECT dc.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       a.site_id,
       a.department_id,
       a.work_package_id,
       p.master_job_number,
       p.name_ar AS person_name_ar,
       s.name_ar AS site_name_ar,
       (p.ss_enrolled_from IS NOT NULL AND p.ss_enrolled_from <= dc.entry_date) AS ss_enrolled,
       p.ss_registered_wage,
       COALESCE(bc.billable_seconds, 0)::integer AS billable_seconds,
       GREATEST(COALESCE(dc.actual_seconds, 0) - COALESCE(bc.billable_seconds, 0), 0)::integer AS non_billable_seconds,
       ss.employee_share AS ss_employee,
       ss.employer_share AS ss_employer
  FROM day_classification dc
  LEFT JOIN attendance_record a ON a.id = dc.attendance_record_id AND a.legal_entity_id = dc.legal_entity_id
  LEFT JOIN person p ON p.id = dc.person_id AND p.legal_entity_id = dc.legal_entity_id
  LEFT JOIN site s ON s.id = a.site_id AND s.legal_entity_id = dc.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = a.work_package_id
   AND wp.legal_entity_id = dc.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(bc.regular_seconds + bc.overtime_seconds + bc.overtime_holiday_seconds), 0)::integer AS billable_seconds
      FROM billing_classification bc
     WHERE bc.attendance_record_id = a.id
       AND bc.legal_entity_id = dc.legal_entity_id
       AND bc.superseded_at IS NULL
  ) bc ON TRUE
  LEFT JOIN ss_assessment ss
    ON ss.person_id = dc.person_id
   AND ss.legal_entity_id = dc.legal_entity_id
   AND ss.year_month = to_char(dc.entry_date, 'YYYY-MM');
COMMENT ON VIEW rm_classified_day IS 'Phase 8 day-grain classification projection; monthly Social Security values remain per-day and non-summable (R-10, A-18, PD-39).';

CREATE VIEW rm_payslip AS
WITH current_payslip AS (
  SELECT DISTINCT ON (ps.employment_contract_id, ps.period_ref)
         ps.*, pr.version_kind
    FROM payslip ps
    JOIN payroll_run pr
      ON pr.id = ps.payroll_run_id
     AND pr.legal_entity_id = ps.legal_entity_id
   WHERE pr.status IN ('completed', 'frozen')
     AND ps.status <> 'halted'
   ORDER BY ps.employment_contract_id, ps.period_ref,
            CASE pr.version_kind WHEN 'payment' THEN 3 WHEN 'post_audit' THEN 2 ELSE 1 END DESC,
            pr.sequence DESC, pr.id DESC
)
SELECT ps.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       s.id AS site_id,
       d.id AS department_id,
       wp.id AS work_package_id,
       p.master_job_number,
       p.name_ar AS person_name_ar,
       s.name_ar AS site_name_ar,
       ps.gross,
       ps.deductions,
       ps.net,
       ss.employee_share AS ss_employee,
       ss.employer_share AS ss_employer,
       ps.payroll_run_id,
       ps.version_kind,
       ps.status,
       EXISTS (
         SELECT 1
          FROM settlement st
          JOIN payment_instruction pi ON pi.settlement_id = st.id
          WHERE st.person_id = ps.person_id
            AND st.legal_entity_id = ps.legal_entity_id
            AND st.period_ref = ps.period_ref
            AND st.status <> 'superseded'
            AND pi.status IN ('موقف', 'موقف_للمخالصة')
       ) AS held,
       CASE WHEN ps.gross = 0 THEN NULL
            ELSE COALESCE(ot.overtime_amount, 0) * 100 / ps.gross
        END AS overtime_pay_percent,
       ps.period_ref,
       ps.id AS payslip_id
  FROM current_payslip ps
  LEFT JOIN person p ON p.id = ps.person_id AND p.legal_entity_id = ps.legal_entity_id
  LEFT JOIN employment_contract ec
    ON ec.id = ps.employment_contract_id
   AND ec.legal_entity_id = ps.legal_entity_id
  LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ps.legal_entity_id
  LEFT JOIN department d ON d.id = ec.department_id AND d.legal_entity_id = ps.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = ec.work_package_id
   AND wp.legal_entity_id = ps.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT SUM(pl.amount) FILTER (WHERE pl.line_type = 'ss_employee')::numeric(18,4) AS employee_share,
           SUM(pl.amount) FILTER (WHERE pl.line_type = 'ss_employer_display')::numeric(18,4) AS employer_share
      FROM payslip_line pl
     WHERE pl.payslip_id = ps.id
       AND pl.legal_entity_id = ps.legal_entity_id
  ) ss ON TRUE
  LEFT JOIN LATERAL (
    SELECT SUM(pl.amount) AS overtime_amount
      FROM payslip_line pl
     WHERE pl.payslip_id = ps.id
       AND pl.legal_entity_id = ps.legal_entity_id
       AND pl.hour_class = 'overtime'
  ) ot ON TRUE;
COMMENT ON VIEW rm_payslip IS 'Phase 8 current payslip at slip grain, using the payroll line reader version priority; SS shares come from this slip’s own lines; held checks non-superseded settlements; A-13 OT pay includes priced overtime only, excluding informational unauthorised overtime and holiday/rest-day premiums (R-10, W1-11, A-13).';

CREATE VIEW rm_billing_line AS
SELECT bl.legal_entity_id,
       COALESCE(wp.client_id, cc.client_id) AS client_id,
       COALESCE(ar.site_id, ec.site_id) AS site_id,
       bl.department_id,
       bl.work_package_id,
       bl.person_id,
       bl.employment_contract_id,
       bl.entry_date,
       bl.period_of_work,
       bl.hour_class,
       bl.quantity_seconds,
       bl.uom,
       bl.unit_rate,
       bl.amount,
       bl.exact_amount,
       bl.billable,
       bl.status
  FROM billing_line bl
  LEFT JOIN commercial_contract cc
    ON cc.id = bl.commercial_contract_id
   AND cc.legal_entity_id = bl.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = bl.work_package_id
   AND wp.legal_entity_id = bl.legal_entity_id
  LEFT JOIN attendance_record ar
    ON ar.id = bl.attendance_record_id
   AND ar.legal_entity_id = bl.legal_entity_id
  LEFT JOIN employment_contract ec
    ON ec.id = bl.employment_contract_id
   AND ec.legal_entity_id = bl.legal_entity_id
 WHERE bl.status <> 'void';
COMMENT ON VIEW rm_billing_line IS 'Phase 8 billing-line projection keeps its stored department and hour-second quantity; the work-package id supplies its own client and void rows are excluded (R-5, R-6, R-10).';

CREATE VIEW rm_advance AS
SELECT a.legal_entity_id,
       c.client_id,
       c.site_id,
       c.department_id,
       c.work_package_id,
       a.person_id,
       p.master_job_number,
       p.name_ar AS person_name_ar,
       a.voucher_no,
       a.requested_amount,
       a.approved_amount,
       CASE
         WHEN a.status = 'disbursed'
          AND a.recovery_status NOT IN ('written_off', 'recovered')
           THEN COALESCE(a.approved_amount, a.requested_amount) - COALESCE(inst.paid, 0)
         ELSE 0::numeric
       END AS outstanding_balance,
       a.status,
       COALESCE(inst.installments_total, 0)::integer AS installments_total,
       COALESCE(inst.installments_posted, 0)::integer AS installments_posted
  FROM advance a
  LEFT JOIN person p ON p.id = a.person_id AND p.legal_entity_id = a.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT ec.site_id,
           COALESCE(wp.client_id, s.client_id) AS client_id,
           ec.department_id,
           ec.work_package_id
      FROM employment_contract ec
      LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ec.legal_entity_id
      LEFT JOIN work_package wp
        ON wp.id = ec.work_package_id
       AND wp.legal_entity_id = ec.legal_entity_id
     WHERE ec.person_id = a.person_id
       AND ec.legal_entity_id = a.legal_entity_id
       AND ec.effective_from <= (a.requested_at AT TIME ZONE 'Asia/Amman')::date
       AND (ec.effective_to IS NULL OR (a.requested_at AT TIME ZONE 'Asia/Amman')::date < ec.effective_to)
     ORDER BY ec.is_primary DESC, ec.effective_from DESC, ec.id
     LIMIT 1
  ) c ON TRUE
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ai.amount) FILTER (WHERE ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted), 0)::numeric AS paid,
           COUNT(*)::integer AS installments_total,
           COUNT(*) FILTER (WHERE ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted)::integer AS installments_posted
      FROM advance_installment ai
     WHERE ai.advance_id = a.id
       AND ai.legal_entity_id = a.legal_entity_id
  ) inst ON TRUE
;
COMMENT ON VIEW rm_advance IS 'Phase 8 advance projection; outstanding balance follows the disbursed and open-recovery rule with posted installments only, and person scope resolves at requested_at in Asia/Amman (P-6, R-6, R-10, A-18, PD-39).';

CREATE VIEW rm_exception_ledger AS
SELECT e.legal_entity_id,
       COALESCE(wp.client_id, s.client_id, wp_site.client_id) AS client_id,
       COALESCE(s.id, wp_site.id) AS site_id,
       d.id AS department_id,
       wp.id AS work_package_id,
       e.id,
       e.override_id,
       e.kind,
       e.at,
       e.actor_id,
       COALESCE(NULLIF(e.subject_ref->>'person_id', ''), o.subject_ref->>'person_id') AS person_id,
       e.subject_ref,
       e.computed_value,
       e.applied_value,
       e.delta,
       e.reason_code_id,
       e.note
  FROM exception_ledger_entry e
  LEFT JOIN "override" o ON o.id = e.override_id AND o.legal_entity_id = e.legal_entity_id
  LEFT JOIN person p
    ON p.id = COALESCE(NULLIF(e.subject_ref->>'person_id', ''), o.subject_ref->>'person_id')
   AND p.legal_entity_id = e.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT ec.site_id, ec.department_id, ec.work_package_id
      FROM employment_contract ec
     WHERE ec.person_id = p.id
       AND ec.legal_entity_id = e.legal_entity_id
       AND ec.effective_from <= (e.at AT TIME ZONE 'Asia/Amman')::date
       AND (ec.effective_to IS NULL OR (e.at AT TIME ZONE 'Asia/Amman')::date < ec.effective_to)
     ORDER BY ec.is_primary DESC, ec.effective_from DESC, ec.id
     LIMIT 1
  ) ec ON TRUE
  LEFT JOIN site s
    ON s.id = COALESCE(NULLIF(e.subject_ref->>'site_id', ''), ec.site_id)
   AND s.legal_entity_id = e.legal_entity_id
  LEFT JOIN department d
    ON d.id = COALESCE(NULLIF(e.subject_ref->>'department_id', ''), ec.department_id)
   AND d.legal_entity_id = e.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = COALESCE(NULLIF(e.subject_ref->>'work_package_id', ''), ec.work_package_id)
   AND wp.legal_entity_id = e.legal_entity_id
  LEFT JOIN site wp_site ON wp_site.id = d.site_id AND wp_site.legal_entity_id = e.legal_entity_id;
COMMENT ON VIEW rm_exception_ledger IS 'Phase 8 exception projection; contract scope resolves as of the Amman ledger event date and a work-package id supplies that package’s own client (R-10, PD-39).';

CREATE VIEW rm_profitability AS
WITH latest_snapshot AS (
  SELECT DISTINCT ON (ps.scope_kind, ps.scope_ref, ps.period) ps.*
    FROM profitability_snapshot ps
   ORDER BY ps.scope_kind, ps.scope_ref, ps.period, ps.computed_at DESC, ps.id DESC
)
SELECT ps.legal_entity_id,
       COALESCE(scope_client.id, cc.client_id, wp.client_id, scope_site.client_id, dept_site.client_id) AS client_id,
       CASE WHEN ps.scope_kind = 'site' THEN scope_site.id
            WHEN ps.scope_kind = 'department' THEN dept_site.id END AS site_id,
       CASE WHEN ps.scope_kind = 'department' THEN d.id END AS department_id,
       CASE WHEN ps.scope_kind = 'work_package' THEN wp.id END AS work_package_id,
       COALESCE(scope_site.name_ar, dept_site.name_ar) AS site_name_ar,
       client.name_ar AS client_name_ar,
       ps.scope_kind,
       ps.revenue,
       ps.labour_cost,
       ps.non_labour_cost,
       ps.margin,
       ps.special_month_gap,
       ps.roster_variance,
       ps.coverage_gap,
       ps.unbilled_cost,
       ps.corrections_applied,
       ps.period
  FROM latest_snapshot ps
  LEFT JOIN site scope_site
    ON ps.scope_kind = 'site' AND scope_site.id = ps.scope_ref
   AND scope_site.legal_entity_id = ps.legal_entity_id
  LEFT JOIN department d
    ON ps.scope_kind = 'department' AND d.id = ps.scope_ref
   AND d.legal_entity_id = ps.legal_entity_id
  LEFT JOIN site dept_site
    ON d.site_id = dept_site.id AND dept_site.legal_entity_id = ps.legal_entity_id
  LEFT JOIN work_package wp
    ON ps.scope_kind = 'work_package' AND wp.id = ps.scope_ref
   AND wp.legal_entity_id = ps.legal_entity_id
  LEFT JOIN commercial_contract cc
    ON ps.scope_kind = 'commercial_contract' AND cc.id = ps.scope_ref
   AND cc.legal_entity_id = ps.legal_entity_id
  LEFT JOIN client scope_client
    ON ps.scope_kind = 'client' AND scope_client.id = ps.scope_ref
   AND scope_client.legal_entity_id = ps.legal_entity_id
  LEFT JOIN client
    ON client.id = COALESCE(scope_client.id, cc.client_id, wp.client_id, scope_site.client_id, dept_site.client_id)
   AND client.legal_entity_id = ps.legal_entity_id;
COMMENT ON VIEW rm_profitability IS 'Phase 8 profitability exposes the latest snapshot per (scope_kind, scope_ref, period) at snapshot grain and uses a work-package scope reference by id without a validity-date join (R-10, W1-11, W1-13).';

CREATE VIEW rm_coverage_commitment AS
WITH latest_snapshot AS (
  SELECT DISTINCT ON (cs.commercial_contract_id, cs.department_id, cs.period) cs.*
    FROM coverage_commitment_snapshot cs
   ORDER BY cs.commercial_contract_id, cs.department_id, cs.period, cs.computed_at DESC, cs.id DESC
)
SELECT cs.legal_entity_id,
       COALESCE(c.client_id, s.client_id) AS client_id,
       s.id AS site_id,
       d.id AS department_id,
       NULL::text AS work_package_id,
       cs.commercial_contract_id,
       cs.period,
       cs.declared_posts,
       cs.employed_heads,
       cs.delivered_seconds,
       cs.gap_value,
       cs.ot_cover_margin,
       cs.coverage_pct
  FROM latest_snapshot cs
  LEFT JOIN commercial_contract c
    ON c.id = cs.commercial_contract_id AND c.legal_entity_id = cs.legal_entity_id
  LEFT JOIN department d
    ON d.id = cs.department_id AND d.legal_entity_id = cs.legal_entity_id
  LEFT JOIN site s
    ON s.id = d.site_id AND s.legal_entity_id = cs.legal_entity_id;
COMMENT ON VIEW rm_coverage_commitment IS 'Phase 8 coverage exposes the latest snapshot per (commercial_contract_id, department_id, period), at contract/department/site-period grain and never joined per person (R-10, PD-39).';

CREATE VIEW rm_roster_assignment AS
SELECT pa.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       ec.site_id,
       pa.department_id,
       ec.work_package_id,
       pa.person_id,
       pa.employment_contract_id,
       s.name_ar AS site_name_ar,
       d.name_ar AS department_name_ar,
       rp.code AS pattern_code,
       pa.reason AS assignment_reason,
       pa.valid_from,
       pa.valid_to
  FROM pattern_assignment pa
  LEFT JOIN employment_contract ec
    ON ec.id = pa.employment_contract_id AND ec.legal_entity_id = pa.legal_entity_id
  LEFT JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
  LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = pa.legal_entity_id
  LEFT JOIN department d ON d.id = pa.department_id AND d.legal_entity_id = pa.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = ec.work_package_id
   AND wp.legal_entity_id = pa.legal_entity_id;
COMMENT ON VIEW rm_roster_assignment IS 'Phase 8 roster assignment keeps assignment dates; contract joins are by id and the work-package id supplies that package’s own client (R-10).';

CREATE VIEW rm_fixed_exceptions_ledger AS
SELECT legal_entity_id, client_id, site_id, department_id, work_package_id,
       id, override_id, kind, at, actor_id, person_id, subject_ref,
       computed_value, applied_value, delta, reason_code_id, note
  FROM rm_exception_ledger;
COMMENT ON VIEW rm_fixed_exceptions_ledger IS 'Phase 8 fixed exception builder projection over the R-10 exception read model.';

CREATE VIEW rm_fixed_ss_coverage_exceptions AS
SELECT ss.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       ec.site_id,
       ec.department_id,
       ec.work_package_id,
       ss.person_id,
       ss.year_month,
       p.name_ar AS person_name_ar,
       p.master_job_number,
       ss.employment_types,
       ss.aggregated_days,
       ss.covered,
       ss.coverage_basis,
       ss.pot,
       ss.employee_share,
       ss.employer_share,
       ss.posting_payslip_id,
       ss.override_id,
       ss.trace_id,
       ss.pot_warning,
       ss.warning_reason_code_id,
       ss.warning_acknowledged_by,
       ss.warning_acknowledged_at,
       ss.ceiling_applied,
       ss.payroll_run_id
  FROM ss_assessment ss
  LEFT JOIN person p ON p.id = ss.person_id AND p.legal_entity_id = ss.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT ec.site_id, ec.department_id, ec.work_package_id
      FROM employment_contract ec
     WHERE ec.person_id = ss.person_id
       AND ec.legal_entity_id = ss.legal_entity_id
       AND ec.effective_from < ((ss.year_month || '-01')::date + INTERVAL '1 month')
       AND (ec.effective_to IS NULL OR ec.effective_to > (ss.year_month || '-01')::date)
     ORDER BY ec.effective_from DESC, ec.is_primary DESC, ec.id
     LIMIT 1
  ) ec ON TRUE
  LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ss.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = ec.work_package_id
   AND wp.legal_entity_id = ss.legal_entity_id;
COMMENT ON VIEW rm_fixed_ss_coverage_exceptions IS 'Phase 8 fixed Social Security projection; the contract is resolved by month overlap and its work package is joined by id to use that package’s client (R-10, A-18, W1-13).';

CREATE VIEW rm_fixed_hire_date_coverage AS
SELECT p.legal_entity_id,
       c.client_id,
       c.site_id,
       c.department_id,
       c.work_package_id,
       p.id AS person_id,
       p.master_job_number,
       p.name_ar AS person_name_ar,
       p.status,
       p.hire_date,
       plan.status AS plan_status,
       plan.source_ref
  FROM person p
  CROSS JOIN LATERAL (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Amman')::date AS as_of
  ) report_clock
  LEFT JOIN LATERAL (
    SELECT ec.site_id,
           COALESCE(wp.client_id, s.client_id) AS client_id,
           ec.department_id,
           ec.work_package_id
      FROM employment_contract ec
      LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ec.legal_entity_id
      LEFT JOIN work_package wp
        ON wp.id = ec.work_package_id
       AND wp.legal_entity_id = ec.legal_entity_id
     WHERE ec.person_id = p.id
       AND ec.legal_entity_id = p.legal_entity_id
       AND ec.is_primary
       AND ec.effective_from <= report_clock.as_of
       AND (ec.effective_to IS NULL OR report_clock.as_of < ec.effective_to)
     ORDER BY ec.effective_from DESC, ec.id LIMIT 1
  ) c ON TRUE
  LEFT JOIN LATERAL (
    SELECT obp.status, obp.source_ref
     FROM opening_balance_plan obp
     WHERE obp.person_id = p.id
       AND obp.legal_entity_id = p.legal_entity_id
       AND obp.kind = 'hire_date'
       AND obp.status <> 'void'
     ORDER BY obp.entered_at DESC, obp.id DESC LIMIT 1
  ) plan ON TRUE
 WHERE p.status = 'active';
COMMENT ON VIEW rm_fixed_hire_date_coverage IS 'Phase 8 fixed hire-date projection; current contract scope resolves as of the Amman report date and the work-package id supplies its own client (R-10, PD-39).';

CREATE VIEW rm_fixed_cross_statement_duplicates AS
SELECT q.legal_entity_id,
       COALESCE(wp.client_id, s.client_id, dept_site.client_id) AS client_id,
       COALESCE(s.id, dept_site.id) AS site_id,
       q.department_id,
       wp.id AS work_package_id,
       q.id,
       q.kind,
       q.severity,
       q.subject_ref,
       q.subject_key,
       q.person_id,
       p.name_ar AS person_name_ar,
       p.master_job_number AS job_no,
       q.detected_at
  FROM review_queue_item q
  LEFT JOIN person p ON p.id = q.person_id AND p.legal_entity_id = q.legal_entity_id
  LEFT JOIN site s ON s.id = q.site_id AND s.legal_entity_id = q.legal_entity_id
  LEFT JOIN department d ON d.id = q.department_id AND d.legal_entity_id = q.legal_entity_id
  LEFT JOIN site dept_site ON dept_site.id = d.site_id AND dept_site.legal_entity_id = q.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT ec.work_package_id
      FROM employment_contract ec
     WHERE ec.person_id = q.person_id
       AND ec.legal_entity_id = q.legal_entity_id
       AND ec.effective_from <= (q.detected_at AT TIME ZONE 'Asia/Amman')::date
       AND (ec.effective_to IS NULL OR (q.detected_at AT TIME ZONE 'Asia/Amman')::date < ec.effective_to)
     ORDER BY ec.is_primary DESC, ec.effective_from DESC, ec.id LIMIT 1
  ) ec ON TRUE
  LEFT JOIN work_package wp
    ON wp.id = ec.work_package_id
   AND wp.legal_entity_id = q.legal_entity_id
 WHERE q.kind = 'cross_statement_duplicate';
COMMENT ON VIEW rm_fixed_cross_statement_duplicates IS 'Phase 8 fixed duplicate-review builder projection; contract scope follows the detected row date and the work-package id supplies its own client (R-10, PD-39).';

CREATE VIEW rm_fixed_eos_accrual AS
SELECT e.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       ec.site_id,
       ec.department_id,
       ec.work_package_id,
       e.id,
       e.person_id,
       p.name_ar AS person_name_ar,
       p.master_job_number,
       e.as_of,
       e.hire_date,
       e.service_days,
       e.service_years,
       e.last_basic_wage,
       CASE
         WHEN ec.id IS NULL THEN 'no_active_contract'
         WHEN ec.pay_rate_kind <> 'monthly' THEN 'eos_wage_base_unsupported'
         ELSE NULL
       END AS reason,
       e.template_code,
       e.enrolment_date,
       e.enrolled_service_share,
       e.accrued,
       e.trace_id,
       e.confirmed
  FROM eos_accrual e
  LEFT JOIN person p
    ON p.id = e.person_id
   AND p.legal_entity_id = e.legal_entity_id
  LEFT JOIN LATERAL (
    SELECT c.id,
           c.site_id,
           c.department_id,
           c.work_package_id,
           c.pay_rate_kind
      FROM employment_contract c
     WHERE c.person_id = e.person_id
       AND c.legal_entity_id = e.legal_entity_id
       AND c.effective_from <= e.as_of
       AND (c.effective_to IS NULL OR e.as_of < c.effective_to)
     ORDER BY c.is_primary DESC, c.effective_from DESC, c.id
     LIMIT 1
  ) ec ON TRUE
  LEFT JOIN site s
    ON s.id = ec.site_id
   AND s.legal_entity_id = e.legal_entity_id
  LEFT JOIN work_package wp
    ON wp.id = ec.work_package_id
   AND wp.legal_entity_id = e.legal_entity_id;

COMMENT ON VIEW rm_fixed_eos_accrual IS
  'Phase 8 fixed EOS projection; keeps template provenance separate from the reason derived from the contract in force on as_of; the work-package id supplies its own client (R-4, R-10, PD-39).';

CREATE VIEW rm_fixed_payslip_statement AS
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
       COALESCE(pl.trace_id, ps.trace_id) AS trace_id
  FROM rm_payslip current
  JOIN payslip ps
    ON ps.id = current.payslip_id AND ps.legal_entity_id = current.legal_entity_id
  JOIN payslip_line pl
    ON pl.payslip_id = ps.id AND pl.legal_entity_id = current.legal_entity_id
  LEFT JOIN person p ON p.id = ps.person_id AND p.legal_entity_id = ps.legal_entity_id
  LEFT JOIN settlement_category sc ON sc.id = pl.settlement_category_id
;
COMMENT ON VIEW rm_fixed_payslip_statement IS 'Phase 8 fixed statement projection uses the current payslip version; header amounts repeat at payslip-line grain and are non-summable (R-10, R-11, A-18, PD-39).';

CREATE VIEW rm_fixed_monthly_statement AS
SELECT st.legal_entity_id,
       COALESCE(wp.client_id, s.client_id) AS client_id,
       s.id AS site_id,
       ec.department_id,
       wp.id AS work_package_id,
       st.person_id,
       st.period_ref,
       st.id AS settlement_id,
       st.pay_cycle_id
  FROM settlement st
  LEFT JOIN LATERAL (
    SELECT ec.site_id, ec.department_id, ec.work_package_id
      FROM employment_contract ec
     WHERE ec.person_id = st.person_id
       AND ec.legal_entity_id = st.legal_entity_id
       AND ec.effective_from < ((st.period_ref || '-01')::date + INTERVAL '1 month')
       AND (ec.effective_to IS NULL OR ec.effective_to > (st.period_ref || '-01')::date)
     ORDER BY ec.effective_from DESC, ec.is_primary DESC, ec.id LIMIT 1
  ) ec ON TRUE
  LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = st.legal_entity_id
  LEFT JOIN work_package wp ON wp.id = ec.work_package_id AND wp.legal_entity_id = st.legal_entity_id
 WHERE st.status = 'settled';
COMMENT ON VIEW rm_fixed_monthly_statement IS 'Phase 8 monthly print source exposes settled rows with settlement and pay-cycle identity; assembled drafts are excluded because they have no net payable and settle rewrites the row in place; the work-package id supplies its own client (R-10, A-11, W1-37).';

-- 0002 gives app_role default table DML, so views explicitly retain read-only access.
DO $$
DECLARE app_role text := current_setting('tajwal.app_role');
        view_name text;
BEGIN
  FOREACH view_name IN ARRAY ARRAY[
    'rm_person','rm_employment_contract','rm_attendance_day','rm_classified_day','rm_payslip',
    'rm_billing_line','rm_advance','rm_exception_ledger','rm_profitability','rm_coverage_commitment',
    'rm_roster_assignment','rm_fixed_cross_statement_duplicates','rm_fixed_eos_accrual',
    'rm_fixed_exceptions_ledger','rm_fixed_hire_date_coverage','rm_fixed_monthly_statement',
    'rm_fixed_payslip_statement','rm_fixed_ss_coverage_exceptions'
  ] LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON %I FROM %I', view_name, app_role);
    EXECUTE format('GRANT SELECT ON %I TO %I', view_name, app_role);
  END LOOP;
END
$$;
