SELECT json_agg(json_build_object(
        'alias', p.name_ar,
        'status', p.status,
        'hire_date', p.hire_date,
        'site_code', s.code,
        'draft_status', od.status,
        'same_submitter_reviewer', (od.submitted_by=od.reviewed_by),
        'identity_document_count', (SELECT count(*) FROM person_document pd WHERE pd.person_id=p.id AND pd.kind='id_passport'),
        'photo_document_count', (SELECT count(*) FROM person_document pd WHERE pd.person_id=p.id AND pd.kind='photo'),
        'has_job_number', (p.master_job_number IS NOT NULL)
      ) ORDER BY p.name_ar)
      FROM person p
      JOIN onboarding_draft od ON od.person_id=p.id
      JOIN site s ON s.id=od.site_id
      WHERE p.name_ar IN ('موظف QA-E01 تجريبي','موظف QA-E02 تجريبي','موظف QA-E03 تجريبي','موظف QA-E04 تجريبي');
