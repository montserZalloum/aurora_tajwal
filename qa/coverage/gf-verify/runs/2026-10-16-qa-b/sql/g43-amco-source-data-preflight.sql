\echo 'SOURCE SNAPSHOT DATA COUNTS'
SELECT current_database() AS database,
       (SELECT max(version) FROM schema_migration) AS migration_head,
       (SELECT count(*) FROM employment_contract) AS contracts,
       (SELECT count(*) FROM attendance_record WHERE NOT voided_by_reattribution) AS attendance_records,
       (SELECT count(*) FROM daily_sheet) AS daily_sheets,
       (SELECT count(*) FROM work_package WHERE status = 'active') AS active_work_packages,
       (SELECT count(*) FROM billing_run) AS billing_runs;

\echo 'DEPARTMENT RENAME FIELDS'
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'department'
  AND column_name IN ('name_ar', 'name_en', 'code', 'created_at', 'opened_on', 'closed_on', 'site_id');

\echo 'DUPLICATE TITLES AND REFERENCING CONTRACTS/GRADE COUNTS'
SELECT j.id, j.code, j.name_ar, j.name_en, j.created_at,
       (SELECT count(*) FROM employment_contract ec WHERE ec.job_title_id = j.id) AS contracts,
       (SELECT count(*) FROM grade g WHERE g.job_title_id = j.id AND g.archived_at IS NULL) AS grades
FROM job_title j
WHERE j.archived_at IS NULL
  AND lower(btrim(j.name_ar)) = lower(btrim('Housekeeping'))
ORDER BY j.created_at, j.id;

\echo 'LIVE GRADE OPTIONS'
SELECT to_jsonb(g)::text AS grade
FROM grade g
WHERE g.archived_at IS NULL
ORDER BY g.created_at, g.id;

\echo 'OVERLAPPING SAME-NAME DEPARTMENTS BEFORE 1269 SERIES MIGRATION'
SELECT a.id AS first_id, a.code AS first_code, a.name_ar AS first_name_ar,
       a.created_at AS first_created_at, a.opened_on AS first_opened_on,
       a.closed_on AS first_closed_on,
       b.id AS later_id, b.code AS later_code, b.name_ar AS later_name_ar,
       b.created_at AS later_created_at, b.opened_on AS later_opened_on,
       b.closed_on AS later_closed_on, a.site_id,
       (SELECT count(*) FROM employment_contract ec WHERE ec.department_id = a.id) AS first_contracts,
       (SELECT count(*) FROM employment_contract ec WHERE ec.department_id = b.id) AS later_contracts,
       (SELECT count(*) FROM attendance_record ar WHERE ar.department_id = a.id) AS first_attendance,
       (SELECT count(*) FROM attendance_record ar WHERE ar.department_id = b.id) AS later_attendance
FROM department a
JOIN department b ON b.site_id = a.site_id
                  AND lower(btrim(b.name_ar)) = lower(btrim(a.name_ar))
                  AND b.id > a.id
                  AND daterange(b.opened_on, b.closed_on, '[)')
                      && daterange(a.opened_on, a.closed_on, '[)')
ORDER BY a.site_id, lower(btrim(a.name_ar)), a.id, b.id;

\echo 'AMCO JULY CONTRACT/LINKAGE AGGREGATE'
SELECT json_build_object(
  'contracts', count(DISTINCT ec.id),
  'contractsWithoutWorkPackage', count(DISTINCT ec.id) FILTER (WHERE ec.work_package_id IS NULL),
  'contractsWithoutGrade', count(DISTINCT ec.id) FILTER (WHERE ec.grade_id IS NULL),
  'july1Records', count(ar.id) FILTER (WHERE ar.entry_date = DATE '2026-07-01'),
  'july1PayableHours', coalesce(sum(ar.payable_seconds) FILTER (WHERE ar.entry_date = DATE '2026-07-01'), 0) / 3600.0,
  'allRecords', count(ar.id),
  'allPayableHours', coalesce(sum(ar.payable_seconds), 0) / 3600.0
) AS july_fixture
FROM employment_contract ec
JOIN attendance_record ar ON ar.employment_contract_id = ec.id AND NOT ar.voided_by_reattribution
WHERE ec.effective_from = DATE '2026-07-01';

\echo 'AMCO COMMERCIAL CONTRACT AND PERIODS'
SELECT to_jsonb(cc)::text AS commercial_contract
FROM commercial_contract cc
JOIN client c ON c.id = cc.client_id
WHERE cc.code = 'AMCO-2026-07';
SELECT to_jsonb(ap)::text AS accounting_period
FROM accounting_period ap;

\echo 'EXISTING BILLING RUN AND LINE SHAPE'
SELECT to_jsonb(r)::text AS billing_run
FROM billing_run r
WHERE trim(r.period::text) = '2026-07'
ORDER BY r.started_at DESC, r.id DESC
LIMIT 1;
SELECT to_jsonb(bl)::text AS billing_line
FROM billing_line bl
LIMIT 1;
