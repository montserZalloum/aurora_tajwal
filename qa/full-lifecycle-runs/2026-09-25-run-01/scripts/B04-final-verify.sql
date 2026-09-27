WITH ranked AS (
        SELECT p.id,p.name_ar,p.created_at,p.master_job_number,row_number() OVER (PARTITION BY p.name_ar ORDER BY p.created_at,p.id) AS created_rank
        FROM person p JOIN onboarding_draft od ON od.person_id=p.id
        WHERE od.status='approved' AND p.status='probation' AND p.name_ar IN ('موظف QA-E01 تجريبي','موظف QA-E02 تجريبي','موظف QA-E03 تجريبي','موظف QA-E04 تجريبي')
      ), grouped AS (
        SELECT r.id,r.name_ar,r.created_rank,count(ec.id) AS contract_count,
          max(ec.attendance_type::text) AS attendance_type,max(ec.pay_rate::text) AS pay_rate,max(ec.pay_rate_kind::text) AS pay_rate_kind,
          max(ec.effective_from::text) AS effective_from,max(ec.effective_to::text) AS effective_to,
          bool_or(ec.overtime_eligible) AS overtime_eligible,bool_or(ec.is_primary) AS is_primary,
          max(s.code) AS site_code,max(d.code) AS department_code,max(jt.code) AS job_title_code
        FROM ranked r LEFT JOIN employment_contract ec ON ec.person_id=r.id
        LEFT JOIN site s ON s.id=ec.site_id LEFT JOIN department d ON d.id=ec.department_id LEFT JOIN job_title jt ON jt.id=ec.job_title_id
        GROUP BY r.id,r.name_ar,r.created_rank
      )
      SELECT json_agg(to_jsonb(grouped) - 'id' ORDER BY name_ar,created_rank) FROM grouped;
