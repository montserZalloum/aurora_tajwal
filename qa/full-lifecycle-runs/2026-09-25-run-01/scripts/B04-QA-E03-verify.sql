WITH ranked AS (
          SELECT p.id, p.name_ar, row_number() OVER (PARTITION BY p.name_ar ORDER BY p.created_at,p.id) AS created_rank
          FROM person p JOIN onboarding_draft od ON od.person_id=p.id
          WHERE od.status='approved' AND p.status='probation' AND p.name_ar IN ('موظف QA-E01 تجريبي','موظف QA-E02 تجريبي','موظف QA-E03 تجريبي','موظف QA-E04 تجريبي')
        )
        SELECT json_build_object(
          'alias', 'موظف QA-E03 تجريبي',
          'approved_matches', (SELECT count(*) FROM ranked r WHERE r.name_ar='موظف QA-E03 تجريبي'),
          'canonical_contracts', (SELECT count(*) FROM employment_contract ec JOIN ranked r ON r.id=ec.person_id WHERE r.name_ar='موظف QA-E03 تجريبي' AND ('QA-E03' <> 'QA-E03' OR r.created_rank=1)),
          'e03_extra_contracts', (SELECT count(*) FROM employment_contract ec JOIN ranked r ON r.id=ec.person_id WHERE r.name_ar='موظف QA-E03 تجريبي' AND r.created_rank>1),
          'e03_extra_biotime_badges', (SELECT count(*) FROM person_identifier pi JOIN ranked r ON r.id=pi.person_id WHERE r.name_ar='موظف QA-E03 تجريبي' AND r.created_rank>1 AND pi.kind IN ('biotime_id','client_badge'))
        );
