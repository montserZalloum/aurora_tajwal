WITH ranked AS (
          SELECT p.id,row_number() OVER (ORDER BY p.created_at,p.id) AS rn FROM person p WHERE p.name_ar='موظف QA-E03 تجريبي'
        )
        SELECT json_build_object('count',count(*),'out_of_roster',bool_and(ar.out_of_roster),'accepted',bool_or(ar.out_of_roster_accepted_at IS NOT NULL),'accepted_at',min(ar.out_of_roster_accepted_at),'entry_date',min(ar.entry_date))
        FROM attendance_record ar JOIN ranked r ON r.id=ar.person_id AND r.rn=1 WHERE ar.entry_date='2026-07-27';
