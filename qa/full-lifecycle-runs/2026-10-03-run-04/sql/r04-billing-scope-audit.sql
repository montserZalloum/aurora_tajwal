\echo 'Commercial contract version chain and active price list'
SELECT cc.id, cc.code, cc.valid_from, cc.valid_to, cc.status, cc.price_list_id,
       cc.supersedes_commercial_contract_id
  FROM commercial_contract cc
 WHERE cc.code = 'CNT-2025-204'
 ORDER BY cc.valid_from, cc.id;

\echo 'Work packages linked to the contract versions'
SELECT wp.id, wp.name, wp.po_number, wp.valid_from, wp.valid_to, wp.status,
       wp.commercial_contract_id, cc.code, cc.valid_from AS contract_valid_from,
       cc.valid_to AS contract_valid_to
  FROM work_package wp
  JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
 WHERE cc.code = 'CNT-2025-204'
 ORDER BY wp.valid_from, wp.id;

\echo 'R04 site employment contracts, work packages, and July attendance counts'
SELECT ec.id AS employment_contract_id, ec.person_id, ec.site_id, ec.department_id,
       ec.work_package_id AS contract_work_package_id, wp.commercial_contract_id,
       cc.code AS package_contract_code, ec.effective_from, ec.effective_to,
       ec.billing_title_id, ec.grade_id, COUNT(ar.id) FILTER (
         WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
       ) AS july_attendance_rows,
       COUNT(ar.id) FILTER (
         WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
           AND ar.work_package_id IS NOT NULL
       ) AS july_rows_with_record_package
  FROM employment_contract ec
  LEFT JOIN work_package wp ON wp.id = ec.work_package_id
  LEFT JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
  LEFT JOIN attendance_record ar ON ar.employment_contract_id = ec.id
 WHERE ec.site_id = (SELECT id FROM site WHERE code = 'QA-PHX-R04-S1')
   AND ec.effective_from < DATE '2026-08-01'
   AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01')
 GROUP BY ec.id, ec.person_id, ec.site_id, ec.department_id, ec.work_package_id,
          wp.commercial_contract_id, cc.code, ec.effective_from, ec.effective_to,
          ec.billing_title_id, ec.grade_id
 ORDER BY ec.person_id, ec.effective_from, ec.id;

\echo 'July attendance rows mapped through record/work contract package'
SELECT ar.entry_date, ar.person_id, ar.employment_contract_id,
       ar.work_package_id AS record_work_package_id,
       ec.work_package_id AS contract_work_package_id,
       COALESCE(ar.work_package_id, ec.work_package_id) AS billing_package_id,
       wp.commercial_contract_id, cc.code AS package_contract_code,
       cc.valid_from AS package_contract_valid_from, cc.valid_to AS package_contract_valid_to,
       ar.billable, ar.payable_seconds
  FROM attendance_record ar
  JOIN employment_contract ec ON ec.id = ar.employment_contract_id
  LEFT JOIN work_package wp ON wp.id = COALESCE(ar.work_package_id, ec.work_package_id)
  LEFT JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
 WHERE ar.site_id = (SELECT id FROM site WHERE code = 'QA-PHX-R04-S1')
   AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
 ORDER BY ar.entry_date, ar.person_id, ar.id;

\echo 'Recent July billing runs and their lines'
SELECT br.id AS run_id, br.scope_kind, br.scope_ref, cc.code,
       br.period, br.status, br.counts, COUNT(bl.id) AS billing_lines
  FROM billing_run br
  LEFT JOIN commercial_contract cc ON cc.id = br.scope_ref
  LEFT JOIN billing_line bl ON bl.run_id = br.id AND bl.status <> 'void'
 WHERE br.period = '2026-07'
   AND (cc.code = 'CNT-2025-204' OR br.id IN ('01M41Q9VSDT2P0A4R9XV64XBXV', '01M41P14F8NCQVTBKERMPRB1PA'))
 GROUP BY br.id, br.scope_kind, br.scope_ref, cc.code, br.period, br.status, br.counts
 ORDER BY br.started_at DESC, br.id;
