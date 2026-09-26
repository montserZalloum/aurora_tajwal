SELECT json_build_object('count', count(*), 'rows', COALESCE(json_agg(json_build_object('serial', d.serial, 'name', d.name, 'site_code', s.code, 'has_credentials', d.has_credentials, 'connection', d.connection)), '[]'::json))
        FROM device d LEFT JOIN site s ON s.id=d.site_id WHERE d.serial='QA-PHX-DEV-01';
