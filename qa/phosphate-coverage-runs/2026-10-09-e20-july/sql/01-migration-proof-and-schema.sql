-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only migration proof and schema inventory; no person data returned.
BEGIN READ ONLY;
SELECT version, name FROM schema_migration ORDER BY version;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name ~* '(attendance|punch|person|leave|daily_sheet|timesheet)'
ORDER BY table_name, ordinal_position;
ROLLBACK;
