SELECT a.id AS first_id, a.code AS first_code, a.name_ar AS first_name_ar,
       a.created_at AS first_created_at, a.series_id AS first_series_id,
       a.opened_on AS first_opened_on, a.closed_on AS first_closed_on,
       b.id AS later_id, b.code AS later_code, b.name_ar AS later_name_ar,
       b.created_at AS later_created_at, b.series_id AS later_series_id,
       b.opened_on AS later_opened_on, b.closed_on AS later_closed_on,
       a.site_id,
       (SELECT count(*) FROM employment_contract ec WHERE ec.department_id = a.id) AS first_contracts,
       (SELECT count(*) FROM employment_contract ec WHERE ec.department_id = b.id) AS later_contracts,
       (SELECT count(*) FROM attendance_record ar WHERE ar.department_id = a.id) AS first_attendance,
       (SELECT count(*) FROM attendance_record ar WHERE ar.department_id = b.id) AS later_attendance
FROM department a
JOIN department b ON b.site_id = a.site_id
                  AND lower(btrim(b.name_ar)) = lower(btrim(a.name_ar))
                  AND b.id > a.id
                  AND b.series_id <> a.series_id
                  AND daterange(b.opened_on, b.closed_on, '[)')
                      && daterange(a.opened_on, a.closed_on, '[)')
ORDER BY a.site_id, lower(btrim(a.name_ar)), a.id, b.id;
