\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT datname
FROM pg_database
WHERE datname IN ('tajwal_qa_gx_a_snap_sheets', 'tajwal_qa_gx_a_noholder')
ORDER BY datname;
ROLLBACK;
