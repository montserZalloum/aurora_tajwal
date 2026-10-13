\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'database', current_database(),
  'migrationHead', (SELECT max(version) FROM schema_migration),
  'sourceCounts', jsonb_build_object(
    'punchEvents', (SELECT count(*) FROM punch_event),
    'punchPairs', (SELECT count(*) FROM punch_pair),
    'attendanceRecords', (SELECT count(*) FROM attendance_record),
    'julyAttendanceRecords', (SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01')
  ),
  'julyDailySheets', jsonb_build_object(
    'count', (SELECT count(*) FROM daily_sheet WHERE sheet_date >= DATE '2026-07-01' AND sheet_date < DATE '2026-08-01'),
    'byStatus', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM daily_sheet WHERE sheet_date >= DATE '2026-07-01' AND sheet_date < DATE '2026-08-01' GROUP BY status) q),
    'approvalInstancesByState', (SELECT coalesce(jsonb_object_agg(state, n), '{}'::jsonb) FROM (SELECT ai.state, count(*) n FROM approval_instance ai JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01' GROUP BY ai.state) q),
    'completedInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01' AND ai.completed_at IS NOT NULL)
  ),
  'activeExternalAccounts', (SELECT count(*) FROM user_account WHERE realm = 'external' AND status = 'active'),
  'activeLinkedExternalAccounts', (SELECT count(*) FROM user_account ua JOIN external_user_link l ON l.user_account_id = ua.id WHERE ua.realm = 'external' AND ua.status = 'active' AND l.offboarded_at IS NULL),
  'readOnly', true,
  'snapshotKind', 'live_partial_manifest_only; not a sheets-ready database clone'
));
ROLLBACK;
