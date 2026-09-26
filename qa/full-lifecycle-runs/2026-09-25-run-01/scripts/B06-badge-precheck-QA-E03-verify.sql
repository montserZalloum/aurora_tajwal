WITH ranked AS (
            SELECT p.id, p.name_ar, row_number() OVER (PARTITION BY p.name_ar ORDER BY p.created_at,p.id) AS created_rank
            FROM person p JOIN onboarding_draft od ON od.person_id=p.id
            WHERE od.status='approved' AND p.status='probation' AND p.name_ar='موظف QA-E03 تجريبي'
          )
          SELECT json_build_object(
            'person_count', (SELECT count(*) FROM ranked),
            'canonical_count', (SELECT count(*) FROM person_identifier pi JOIN ranked r ON r.id=pi.person_id WHERE r.created_rank=1 AND pi.kind='client_badge' AND pi.value='9103' AND pi.scope_device_serial='QA-PHX-DEV-01' AND pi.valid_from='2026-07-01'),
            'extra_count', (SELECT count(*) FROM person_identifier pi JOIN ranked r ON r.id=pi.person_id WHERE r.created_rank>1 AND pi.kind='client_badge' AND pi.value='9103' AND pi.scope_device_serial='QA-PHX-DEV-01')
          );
