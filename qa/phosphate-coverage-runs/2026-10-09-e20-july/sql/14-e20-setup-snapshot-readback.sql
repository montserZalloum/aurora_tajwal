-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only content proof for the refreshed after_setup database; E20 is resolved only through its E-9 source reference.
BEGIN READ ONLY;
SELECT 'snapshot' AS section, current_database() AS value;

SELECT 'category' AS section, code, name_ar, sign::text
  FROM settlement_category
 WHERE code = 'PHOS-JUL26-OTHER-DED';

WITH e20_person AS (
  SELECT DISTINCT person_id FROM opening_balance_plan WHERE source_ref = 'PHOS-JUL26-E20-ANNUAL'
)
SELECT 'balance' AS section, lt.code, lb.as_of::text, lb.opening_days::text,
       lb.accrued::text, lb.taken::text, lb.adjusted::text, lb.available::text,
       lb.contract_year_anchor::text, lb.source
  FROM leave_balance lb
  JOIN e20_person e ON e.person_id = lb.person_id
  JOIN leave_type lt ON lt.id = lb.leave_type_id
 WHERE lt.code = 'ANNUAL';

WITH e20_person AS (
  SELECT DISTINCT person_id FROM opening_balance_plan WHERE source_ref = 'PHOS-JUL26-E20-ANNUAL'
)
SELECT 'request' AS section, lt.code, lr.from_date::text, lr.to_date::text,
       lr.days::text, lr.status, (lr.approved_by IS NOT NULL)::text
  FROM leave_request lr
  JOIN e20_person e ON e.person_id = lr.person_id
  JOIN leave_type lt ON lt.id = lr.leave_type_id
 WHERE lt.code = 'ANNUAL'
   AND lr.from_date BETWEEN DATE '2026-07-05' AND DATE '2026-07-06'
 ORDER BY lr.from_date;
ROLLBACK;

