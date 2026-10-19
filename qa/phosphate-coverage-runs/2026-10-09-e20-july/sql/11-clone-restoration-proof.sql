-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only proof that the clone was restored from the setup snapshot at migration head.
SELECT current_database() AS database_name,
       max(version)::int AS max_schema_migration,
       count(*)::int AS migration_count
  FROM schema_migration;

SELECT (SELECT count(*)::int FROM leave_balance) AS leave_balance_rows,
       (SELECT count(*)::int FROM leave_request) AS leave_request_rows,
       (SELECT status FROM opening_balance_batch WHERE label_ar = 'PHOS-JUL26-OPENING-01' ORDER BY opened_at LIMIT 1) AS preloaded_batch_status;
