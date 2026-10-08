\echo 'QA-E03 July 2026 current day classifications'
SELECT dc.entry_date, dc.roster_day_kind, dc.roster_seconds,
       dc.actual_seconds, dc.basic_seconds, dc.overtime_seconds,
       dc.rest_day_seconds, dc.holiday_seconds, dc.authorised_overtime_seconds,
       dc.unauthorised_overtime_seconds, dc.resolved_multipliers,
       dc.classification_source
  FROM day_classification dc
 WHERE dc.employment_contract_id = '01M41G1C53W2YAJCWCXG29ECZX'
   AND dc.entry_date >= DATE '2026-07-01' AND dc.entry_date < DATE '2026-08-01'
   AND dc.computed_by_run_id IS NOT NULL
 ORDER BY dc.entry_date;

\echo 'QA-E03 classification totals by roster day kind'
SELECT dc.roster_day_kind, COUNT(*) AS days, SUM(dc.actual_seconds) AS actual_seconds,
       SUM(dc.basic_seconds) AS basic_seconds, SUM(dc.overtime_seconds) AS overtime_seconds,
       SUM(dc.rest_day_seconds) AS rest_day_seconds,
       SUM(dc.unauthorised_overtime_seconds) AS unauthorised_overtime_seconds
  FROM day_classification dc
 WHERE dc.employment_contract_id = '01M41G1C53W2YAJCWCXG29ECZX'
   AND dc.entry_date >= DATE '2026-07-01' AND dc.entry_date < DATE '2026-08-01'
   AND dc.computed_by_run_id IS NOT NULL
 GROUP BY dc.roster_day_kind
 ORDER BY dc.roster_day_kind;
