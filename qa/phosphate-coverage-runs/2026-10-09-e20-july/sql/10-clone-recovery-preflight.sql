-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only safety check before restoring the isolated clone from the setup snapshot.
SELECT datname,
       datallowconn
  FROM pg_database
 WHERE datname IN (
   'tajwal_qa_e20jul',
   'tajwal_qa_e20jul_after_setup',
   'tajwal_qa_phosphate_snap_attendance_imported'
 )
 ORDER BY datname;

SELECT datname,
       count(*)::int AS active_sessions
  FROM pg_stat_activity
 WHERE datname IN ('tajwal_qa_e20jul', 'tajwal_qa_e20jul_after_setup')
 GROUP BY datname
 ORDER BY datname;
