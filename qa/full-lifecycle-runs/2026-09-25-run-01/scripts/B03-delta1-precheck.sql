SELECT json_build_object(
  'ot_authorization_gate_from', (SELECT ot_authorization_gate_from::text FROM legal_entity ORDER BY id LIMIT 1),
  'qa_e01_in_progress_drafts', (
    SELECT count(*) FROM onboarding_draft od
    JOIN person p ON p.id = od.person_id
    WHERE p.name_ar = 'موظف QA-E01 تجريبي' AND od.status = 'in_progress'
  ),
  'qa_e01_approved_people', (
    SELECT count(*) FROM person p JOIN onboarding_draft od ON od.person_id = p.id
    WHERE p.name_ar = 'موظف QA-E01 تجريبي' AND od.status = 'approved' AND p.status = 'probation'
  ),
  'qa_e03_people', (
    SELECT count(*) FROM person p JOIN onboarding_draft od ON od.person_id = p.id
    WHERE p.name_ar = 'موظف QA-E03 تجريبي' AND od.status = 'approved' AND p.status = 'probation'
  ),
  'qa_e03_created_order_matches_register_order', (
    SELECT array_agg(p.master_job_number ORDER BY p.created_at, p.id)
           = array_agg(p.master_job_number ORDER BY p.master_job_number, p.id)
    FROM person p JOIN onboarding_draft od ON od.person_id = p.id
    WHERE p.name_ar = 'موظف QA-E03 تجريبي' AND od.status = 'approved' AND p.status = 'probation'
  ),
  'qa_e03_contract_counts_by_creation_order', (
    SELECT json_agg(json_build_object(
      'alias', p.name_ar,
      'contracts', (SELECT count(*) FROM employment_contract ec WHERE ec.person_id = p.id),
      'badges', (SELECT count(*) FROM person_identifier pi WHERE pi.person_id = p.id)
    ) ORDER BY p.created_at, p.id)
    FROM person p JOIN onboarding_draft od ON od.person_id = p.id
    WHERE p.name_ar = 'موظف QA-E03 تجريبي' AND od.status = 'approved' AND p.status = 'probation'
  )
);
