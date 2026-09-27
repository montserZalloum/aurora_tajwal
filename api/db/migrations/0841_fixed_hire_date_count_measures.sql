CREATE OR REPLACE VIEW rm_fixed_hire_date_coverage AS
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
       plan.source_ref,
       CASE WHEN plan.status IS NULL THEN 0 ELSE 1 END AS persons_with_hire_date_plan,
       CASE WHEN plan.status IS NULL THEN 1 ELSE 0 END AS persons_without_hire_date_plan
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

COMMENT ON VIEW rm_fixed_hire_date_coverage IS
  'Phase 8 fixed hire-date projection; current contract scope resolves as of the Amman report date and the work-package id supplies its own client (R-10, PD-39, A-18).';
COMMENT ON COLUMN rm_fixed_hire_date_coverage.persons_with_hire_date_plan IS
  'A-18, reporting spec §2.4: additive per-person count of active people with a non-void hire-date plan.';
COMMENT ON COLUMN rm_fixed_hire_date_coverage.persons_without_hire_date_plan IS
  'A-18, reporting spec §2.4: additive per-person count of active people without a non-void hire-date plan.';
