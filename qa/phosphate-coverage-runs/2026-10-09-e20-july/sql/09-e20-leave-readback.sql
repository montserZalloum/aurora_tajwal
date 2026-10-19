-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only E20 leave balance and request readback via the E-9 annual source reference.
BEGIN READ ONLY;
WITH e20_person AS (
  SELECT DISTINCT person_id
    FROM opening_balance_plan
   WHERE source_ref = 'PHOS-JUL26-E20-ANNUAL'
)
SELECT 'balance' AS row_kind,
       lt.code AS leave_type_code,
       lb.as_of::text AS as_of_date,
       lb.opening_days::text AS opening_days,
       lb.accrued::text AS accrued_days,
       lb.taken::text AS taken_days,
       lb.adjusted::text AS adjusted_days,
       lb.available::text AS available_days,
       lb.contract_year_anchor::text AS contract_year_anchor,
       lb.source AS source,
       NULL::text AS from_date,
       NULL::text AS to_date,
       NULL::text AS request_days,
       NULL::text AS request_status,
       NULL::boolean AS approved_by_present
  FROM leave_balance AS lb
  JOIN e20_person AS e ON e.person_id = lb.person_id
  JOIN leave_type AS lt ON lt.id = lb.leave_type_id
 WHERE lt.code = 'ANNUAL'
UNION ALL
SELECT 'request' AS row_kind,
       lt.code AS leave_type_code,
       NULL::text AS as_of_date,
       NULL::text AS opening_days,
       NULL::text AS accrued_days,
       NULL::text AS taken_days,
       NULL::text AS adjusted_days,
       NULL::text AS available_days,
       NULL::text AS contract_year_anchor,
       NULL::text AS source,
       lr.from_date::text AS from_date,
       lr.to_date::text AS to_date,
       lr.days::text AS request_days,
       lr.status AS request_status,
       (lr.approved_by IS NOT NULL) AS approved_by_present
  FROM leave_request AS lr
  JOIN e20_person AS e ON e.person_id = lr.person_id
  JOIN leave_type AS lt ON lt.id = lr.leave_type_id
 WHERE lt.code = 'ANNUAL'
 ORDER BY row_kind, from_date NULLS FIRST, as_of_date NULLS FIRST;
ROLLBACK;
