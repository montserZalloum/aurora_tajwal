-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only proof after U-104 verified E20's annual plan; the prior action stopped before controls were saved.
BEGIN READ ONLY;
SELECT b.label_ar,
       b.status AS batch_status,
       MAX(p.status) FILTER (WHERE p.source_ref = 'PHOS-JUL26-E20-ANNUAL') AS e20_annual_plan_status,
       MAX(p.days::text) FILTER (WHERE p.source_ref = 'PHOS-JUL26-E20-ANNUAL') AS e20_annual_days,
       MAX(p.contract_year_anchor::text) FILTER (WHERE p.source_ref = 'PHOS-JUL26-E20-ANNUAL') AS e20_annual_anchor,
       COUNT(DISTINCT c.id) AS control_rows,
       COUNT(DISTINCT c.id) FILTER (WHERE c.status = 'pending') AS pending_control_rows
  FROM opening_balance_batch b
  JOIN opening_balance_plan p ON p.batch_id = b.id
  LEFT JOIN migration_control_total c ON c.batch_id = b.id
 WHERE b.label_ar = 'PHOS-JUL26-OPENING-01'
 GROUP BY b.id, b.label_ar, b.status;
ROLLBACK;
