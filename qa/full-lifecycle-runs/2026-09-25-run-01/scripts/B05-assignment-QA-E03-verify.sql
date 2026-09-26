WITH ranked AS (
          SELECT p.id, p.name_ar, row_number() OVER (PARTITION BY p.name_ar ORDER BY p.created_at,p.id) AS created_rank
          FROM person p JOIN onboarding_draft od ON od.person_id=p.id WHERE od.status='approved' AND p.status='probation' AND p.name_ar='موظف QA-E03 تجريبي'
        ), chosen AS (
          SELECT p.id AS person_id, ec.id AS contract_id FROM ranked p JOIN employment_contract ec ON ec.person_id=p.id
          WHERE p.created_rank=1 AND ec.is_primary
        )
        SELECT json_build_object('count', count(pa.id), 'rows', COALESCE(json_agg(json_build_object('pattern_code', rp.code, 'valid_from', pa.valid_from, 'valid_to', pa.valid_to)), '[]'::json))
        FROM chosen c LEFT JOIN pattern_assignment pa ON pa.employment_contract_id=c.contract_id AND pa.valid_from='2026-07-01'
        LEFT JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id;
