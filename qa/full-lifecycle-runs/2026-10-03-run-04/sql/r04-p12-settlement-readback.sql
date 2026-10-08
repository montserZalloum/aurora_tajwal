\pset pager off
SELECT current_database() AS database, p.name_ar AS employee_alias,
       s.period_ref, s.status AS settlement_status,
       s.gross::numeric(18,4) AS gross_jod,
       s.deductions::numeric(18,4) AS deductions_jod,
       s.net::numeric(18,4) AS net_jod,
       s.net_payable::numeric(18,2) AS net_payable_jod,
       cardinality(s.payslip_ids) AS payslip_count,
       settled_by.login AS settled_by,
       pi.id AS payment_instruction_id, pi.channel, pi.status AS instruction_status,
       pi.amount::numeric(18,2) AS instruction_amount_jod,
       pi.payment_file_id
FROM settlement s
JOIN person p ON p.id=s.person_id
LEFT JOIN user_account settled_by ON settled_by.id=s.settled_by
LEFT JOIN payment_instruction pi ON pi.settlement_id=s.id
WHERE s.period_ref='2026-07' AND p.name_ar LIKE 'موظف اختبار QA-E%'
ORDER BY p.name_ar;
