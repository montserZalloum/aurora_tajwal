WITH ranked AS (SELECT p.id,row_number() OVER (ORDER BY p.created_at,p.id) AS rn FROM person p WHERE p.name_ar='موظف QA-E03 تجريبي')
      SELECT json_build_object('rows',COALESCE(json_agg(json_build_object('date',ar.entry_date,'out_of_roster',ar.out_of_roster,'accepted',ar.out_of_roster_accepted_at IS NOT NULL,'accepted_at',ar.out_of_roster_accepted_at) ORDER BY ar.entry_date),'[]'::json),'count',count(*))
      FROM attendance_record ar JOIN ranked r ON r.id=ar.person_id AND r.rn=1 WHERE ar.entry_date IN ('2026-07-13','2026-07-14','2026-07-27','2026-07-28');
