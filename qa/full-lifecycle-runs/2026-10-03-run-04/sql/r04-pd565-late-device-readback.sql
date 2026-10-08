\pset pager off
SELECT current_database() AS database,
       ap.id AS period_id, d.code AS department_code, ap.year_month, ap.status AS period_status,
       p.master_job_number, substring(p.name_ar from '(QA-E0[1-4])') AS cohort_alias,
       (SELECT count(*) FROM attendance_record ar WHERE ar.person_id=p.id AND ar.entry_date=DATE '2026-07-30') AS attendance_records_on_date,
       (SELECT count(*) FROM punch_event pe WHERE pe.device_serial='QA-PHX-R04-D1' AND pe.raw_badge='R04-9401'
         AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date=DATE '2026-07-30') AS device_events_on_date
FROM person p
JOIN employment_contract ec ON ec.person_id=p.id
JOIN department d ON d.id=ec.department_id
JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-07'
WHERE p.master_job_number='88161'
LIMIT 1;

SELECT id AS batch_id, source_file_name, status, row_count, inserted_count, quarantined_count,
       jsonb_pretty(warnings) AS warnings
FROM import_batch
WHERE id='01M42W0Z7R0FDX4B6RPP1NF3CC';

SELECT pe.id AS event_id, pe.source_row_no, pe.raw_badge,
       to_char(pe.punched_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') AS local_at,
       pe.punch_state, pe.cleaning_state, pe.resolution_status, p.master_job_number,
       pe.import_batch_id
FROM punch_event pe
LEFT JOIN person p ON p.id=pe.person_id
WHERE pe.import_batch_id='01M42W0Z7R0FDX4B6RPP1NF3CC'
ORDER BY pe.source_row_no;

SELECT pp.id AS pair_id, to_char(pp.entry_date,'YYYY-MM-DD') AS entry_date,
       to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') AS in_at,
       to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') AS out_at,
       p.master_job_number, pp.employment_contract_id, pp.origin, pp.held_by_item_id,
       pp.import_batch_id
FROM punch_pair pp
LEFT JOIN person p ON p.id=pp.person_id
WHERE pp.import_batch_id='01M42W0Z7R0FDX4B6RPP1NF3CC';

SELECT count(*) AS attendance_records_on_date,
       count(*) FILTER (WHERE ar.punch_pair_id IS NOT NULL) AS device_backed_records_on_date
FROM attendance_record ar
JOIN person p ON p.id=ar.person_id
WHERE p.master_job_number='88161' AND ar.entry_date=DATE '2026-07-30';
