SELECT datname
  FROM pg_database
 WHERE datname IN (
   'tajwal_qa_cem05_202605',
   'tajwal_qa_cem05_202605_snap_p0',
   'tajwal_qa_cem05_202605_snap_smoke_actions',
   'tajwal_qa_cem05_202605_snap_world'
 )
 ORDER BY datname;
