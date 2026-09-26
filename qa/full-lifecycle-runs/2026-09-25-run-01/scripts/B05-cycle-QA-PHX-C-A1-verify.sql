SELECT json_build_object('count', count(*), 'rows', COALESCE(json_agg(json_build_object('code', cd.code, 'length', cd.cycle_length_days, 'anchor', cd.anchor_date, 'sequence', (
          SELECT json_agg(json_build_object('code', st.code, 'days', (seg.value->>'days')::int) ORDER BY seg.ordinality)
          FROM jsonb_array_elements(cd.shift_sequence) WITH ORDINALITY AS seg(value, ordinality)
          LEFT JOIN shift_type st ON st.id::text=(seg.value->>'shift_type_id')
        ), 'site_code', s.code, 'department_code', d.code)), '[]'::json))
        FROM cycle_definition cd LEFT JOIN site s ON s.id=cd.scope_site_id LEFT JOIN department d ON d.id=cd.scope_department_id
        WHERE cd.code='QA-PHX-C-A1';
