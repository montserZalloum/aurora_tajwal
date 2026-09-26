WITH ranked AS (
        SELECT p.id,p.name_ar,row_number() OVER (PARTITION BY p.name_ar ORDER BY p.created_at,p.id) AS created_rank
        FROM person p WHERE p.name_ar IN ('موظف QA-E01 تجريبي','موظف QA-E02 تجريبي','موظف QA-E03 تجريبي','موظف QA-E04 تجريبي')
      )
      SELECT json_build_object('people',COALESCE((SELECT json_agg(json_build_object('alias',replace(replace(r.name_ar,'موظف ',''),' تجريبي',''),'created_rank',r.created_rank,'contracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id=r.id),'badges',(SELECT count(*) FROM person_identifier pi WHERE pi.person_id=r.id AND pi.kind IN ('biotime_id','client_badge')),'attendance_records',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id=r.id)) ORDER BY r.name_ar,r.created_rank) FROM ranked r),'[]'::json));
