SELECT current_database() AS database,
       (SELECT max(version) FROM schema_migration) AS migration_head;

SELECT to_jsonb(j)::text AS job_title,
       (SELECT count(*) FROM employment_contract ec WHERE ec.job_title_id = j.id) AS contracts,
       (SELECT count(*) FROM grade g WHERE g.job_title_id = j.id AND g.archived_at IS NULL) AS grades
FROM job_title j
WHERE j.name_ar IN ('Housekeeping', 'مساندة التدبير المنزلي')
ORDER BY j.created_at, j.id;

SELECT to_jsonb(d)::text AS department,
       (SELECT count(*) FROM employment_contract ec WHERE ec.department_id = d.id) AS contracts,
       (SELECT count(*) FROM attendance_record ar WHERE ar.department_id = d.id) AS attendance_records
FROM department d
WHERE d.name_ar IN ('Housekeeping', 'فريق التدبير المنزلي')
ORDER BY d.created_at, d.id;
