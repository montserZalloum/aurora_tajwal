BEGIN READ ONLY;
SELECT current_database() AS database_name;
SELECT count(*) AS migrations_applied, max(version) AS migration_head
FROM public.schema_migration;
SELECT 'clients' AS entity, count(*) AS rows FROM public.client
UNION ALL SELECT 'sites', count(*) FROM public.site
UNION ALL SELECT 'people', count(*) FROM public.person
UNION ALL SELECT 'employment_contracts', count(*) FROM public.employment_contract
UNION ALL SELECT 'payroll_runs', count(*) FROM public.payroll_run
UNION ALL SELECT 'holidays', count(*) FROM public.holiday
UNION ALL SELECT 'rule_sets', count(*) FROM public.rule_set
UNION ALL SELECT 'device_client_rows', count(*) FROM public.sync_device_client
UNION ALL SELECT 'import_batches', count(*) FROM public.import_batch
UNION ALL SELECT 'timesheet_imports', count(*) FROM public.timesheet_import
UNION ALL SELECT 'timesheet_import_rows', count(*) FROM public.timesheet_import_row
UNION ALL SELECT 'attendance_records', count(*) FROM public.attendance_record
UNION ALL SELECT 'punch_events', count(*) FROM public.punch_event
UNION ALL SELECT 'punch_pairs', count(*) FROM public.punch_pair
UNION ALL SELECT 'unresolved_badge_sightings', count(*) FROM public.unresolved_badge_sighting
ORDER BY entity;
COMMIT;

