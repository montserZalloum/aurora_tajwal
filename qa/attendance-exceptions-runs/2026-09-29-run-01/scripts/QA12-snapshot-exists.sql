BEGIN READ ONLY;
SELECT datname
FROM pg_database
WHERE datname = 'tajwal_qa_att_r01_after_setup';
COMMIT;
