\pset pager off
\echo 'C-1 final approval read-back for the 29 July attendance sheets'
WITH expected(sheet_date) AS (
  SELECT unnest(ARRAY[
    DATE '2026-07-01',DATE '2026-07-02',DATE '2026-07-03',DATE '2026-07-05',DATE '2026-07-06',DATE '2026-07-07',DATE '2026-07-08',DATE '2026-07-09',DATE '2026-07-10',DATE '2026-07-11',
    DATE '2026-07-12',DATE '2026-07-13',DATE '2026-07-14',DATE '2026-07-15',DATE '2026-07-16',DATE '2026-07-17',DATE '2026-07-18',DATE '2026-07-19',DATE '2026-07-20',DATE '2026-07-21',
    DATE '2026-07-22',DATE '2026-07-23',DATE '2026-07-24',DATE '2026-07-25',DATE '2026-07-26',DATE '2026-07-27',DATE '2026-07-28',DATE '2026-07-30',DATE '2026-07-31'
  ]::date[])
)
SELECT e.sheet_date, ds.id AS daily_sheet_id, ds.status AS daily_sheet_status,
       ai.state AS approval_state, r.code AS current_station,
       COUNT(aa.id) AS action_count, ai.completed_at
FROM expected e
LEFT JOIN site s ON s.code='QA-PHX-R04-S1'
LEFT JOIN department d ON d.code='QA-PHX-R04-D1' AND d.site_id=s.id
LEFT JOIN daily_sheet ds ON ds.site_id=s.id AND ds.department_id=d.id AND ds.sheet_date=e.sheet_date
LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
LEFT JOIN approval_station ast ON ast.id=ai.current_station_id
LEFT JOIN role r ON r.id=ast.role_id
LEFT JOIN approval_action aa ON aa.instance_id=ai.id
GROUP BY e.sheet_date,ds.id,ds.status,ai.state,r.code,ai.completed_at
ORDER BY e.sheet_date;
