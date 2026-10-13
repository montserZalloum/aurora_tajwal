SELECT datname
  FROM pg_database
 WHERE datname IN (
   'tajwal_qa_cemo_202607',
   'tajwal_qa_cemo_202607_snap_p0',
   'tajwal_qa_cemo_202607_snap_smoke_actions'
 )
 ORDER BY datname;
