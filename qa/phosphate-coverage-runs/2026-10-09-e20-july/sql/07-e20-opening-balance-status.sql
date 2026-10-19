-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only check of any pre-existing E20 annual opening-balance plan and its batch.
SELECT b.label_ar AS batch_label,
       b.as_of_date::text AS as_of_date,
       b.status AS batch_status,
       p.kind AS plan_kind,
       p.status AS plan_status,
       p.days::text AS plan_days,
       p.source_ref,
       p.contract_year_anchor::text AS contract_year_anchor,
       lt.code AS leave_type_code
  FROM opening_balance_plan AS p
  JOIN opening_balance_batch AS b ON b.id = p.batch_id
  LEFT JOIN leave_type AS lt ON lt.id = p.leave_type_id
 WHERE p.source_ref = 'PHOS-JUL26-E20-ANNUAL'
 ORDER BY b.opened_at, p.entered_at;
