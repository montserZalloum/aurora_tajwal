SELECT json_build_object('count', count(*), 'matching', COALESCE(json_agg(json_build_object('code', st.code, 'name_ar', st.name_ar, 'window_start', st.window_start, 'window_end', st.window_end, 'site_code', s.code)), '[]'::json))
        FROM shift_type st LEFT JOIN site s ON s.id=st.site_id WHERE st.code='QA-PHX-SH-06M';
