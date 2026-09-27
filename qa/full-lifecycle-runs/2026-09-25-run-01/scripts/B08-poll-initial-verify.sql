SELECT json_build_object(
        'batch', (SELECT json_build_object('status', ib.status, 'row_count', ib.row_count, 'inserted_count', ib.inserted_count, 'quarantined_count', ib.quarantined_count, 'imported_at', ib.imported_at, 'window_start', ib.window_start, 'window_end', ib.window_end)
          FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE ib.source_file_name='QA-PHX-2026-07-transactions.xlsx' AND d.serial='QA-PHX-DEV-01' ORDER BY ib.imported_at LIMIT 1),
        'requests', COALESCE((SELECT json_agg(json_build_object('scope_kind', cr.scope_kind, 'period', cr.period::text, 'status', cr.status, 'source_kind', cr.source_kind, 'attempts', cr.attempts, 'requested_at', cr.requested_at, 'started_at', cr.started_at, 'finished_at', cr.finished_at) ORDER BY cr.period)
          FROM classification_request cr JOIN import_batch ib ON (cr.source_ref=ib.id OR ib.id=ANY(cr.source_refs))
          WHERE ib.source_file_name='QA-PHX-2026-07-transactions.xlsx'), '[]'::json),
        'runs', COALESCE((SELECT json_agg(json_build_object('period', r.period, 'status', r.status, 'trigger_kind', r.trigger_kind, 'started_at', r.started_at, 'finished_at', r.finished_at, 'record_count', r.record_count, 'halted_count', r.halted_count, 'queue_items_opened', r.queue_items_opened) ORDER BY r.period)
          FROM classification_run r WHERE r.trigger_kind='import' AND r.period IN ('2026-07','2026-08')), '[]'::json)
      );
