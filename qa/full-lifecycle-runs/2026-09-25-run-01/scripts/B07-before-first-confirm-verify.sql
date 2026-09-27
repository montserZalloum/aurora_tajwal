SELECT json_build_object('count', count(*)) FROM import_batch ib LEFT JOIN device d ON d.id=ib.device_id
        WHERE ib.source_file_name='QA-PHX-2026-07-transactions.xlsx' AND (d.serial='QA-PHX-DEV-01' OR ib.device_id IS NULL);
