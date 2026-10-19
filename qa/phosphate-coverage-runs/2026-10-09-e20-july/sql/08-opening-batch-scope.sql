-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only scope check before any E-9 post.
SELECT b.label_ar AS batch_label,
       b.as_of_date::text AS as_of_date,
       b.status AS batch_status,
       b.control_source,
       count(p.id)::int AS plan_count,
       count(DISTINCT p.person_id)::int AS person_count,
       count(*) FILTER (WHERE p.status = 'verified')::int AS verified_plan_count,
       count(*) FILTER (WHERE p.status = 'posted')::int AS posted_plan_count
  FROM opening_balance_batch AS b
  LEFT JOIN opening_balance_plan AS p ON p.batch_id = b.id AND p.status <> 'void'
 WHERE b.label_ar = 'PHOS-JUL26-OPENING-01'
 GROUP BY b.id, b.label_ar, b.as_of_date, b.status, b.control_source;

SELECT p.kind AS plan_kind,
       p.status AS plan_status,
       lt.code AS leave_type_code,
       count(*)::int AS row_count,
       count(DISTINCT p.person_id)::int AS person_count
  FROM opening_balance_plan AS p
  JOIN opening_balance_batch AS b ON b.id = p.batch_id
  LEFT JOIN leave_type AS lt ON lt.id = p.leave_type_id
 WHERE b.label_ar = 'PHOS-JUL26-OPENING-01'
   AND p.status <> 'void'
 GROUP BY p.kind, p.status, lt.code
 ORDER BY p.kind, p.status, lt.code;

SELECT c.status AS control_status, count(*)::int AS control_count
  FROM migration_control_total AS c
  JOIN opening_balance_batch AS b ON b.id = c.batch_id
 WHERE b.label_ar = 'PHOS-JUL26-OPENING-01'
 GROUP BY c.status
 ORDER BY c.status;
