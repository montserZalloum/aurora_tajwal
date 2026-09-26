SELECT json_build_object(
        'gate', (SELECT ot_authorization_gate_from::text FROM legal_entity ORDER BY id LIMIT 1),
        'e01_in_progress', (SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف QA-E01 تجريبي' AND od.status='in_progress'),
        'e01_approved', (SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف QA-E01 تجريبي' AND od.status='approved' AND p.status='probation'),
        'e03_approved', (SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف QA-E03 تجريبي' AND od.status='approved' AND p.status='probation'),
        'e03_created_order_matches_register_order', (
          SELECT array_agg(p.master_job_number ORDER BY p.created_at,p.id)=array_agg(p.master_job_number ORDER BY p.master_job_number,p.id)
          FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف QA-E03 تجريبي' AND od.status='approved' AND p.status='probation'
        ),
        'e03_contract_counts_by_creation_order', (
          SELECT json_agg(json_build_object(
            'alias',p.name_ar,
            'contracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id=p.id),
            'biotime_badges',(SELECT count(*) FROM person_identifier pi WHERE pi.person_id=p.id AND pi.kind IN ('biotime_id','client_badge'))
          ) ORDER BY p.created_at,p.id)
          FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف QA-E03 تجريبي' AND od.status='approved' AND p.status='probation'
        )
      );
