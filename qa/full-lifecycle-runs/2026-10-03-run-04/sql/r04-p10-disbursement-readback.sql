\pset pager off
SELECT current_database() AS database, pf.id AS payment_file_id,
       pf.channel, pf.scope_ref, pf.status AS file_status,
       pf.instruction_count, pf.total::numeric(18,2) AS file_total_jod,
       generated_by.login AS generated_by,
       pf.transmitted_at, length(pf.sha256) AS sha256_length,
       p.name_ar AS employee_alias, s.status AS settlement_status,
       s.net_payable::numeric(18,2) AS settlement_payable_jod,
       pi.status AS instruction_status, pi.amount::numeric(18,2) AS instruction_amount_jod,
       ps.status AS payslip_status
FROM payment_file pf
JOIN user_account generated_by ON generated_by.id=pf.generated_by
JOIN payment_instruction pi ON pi.payment_file_id=pf.id
JOIN settlement s ON s.id=pi.settlement_id
JOIN person p ON p.id=pi.person_id
JOIN payslip ps ON ps.id=ANY(s.payslip_ids)
WHERE pf.id='01M42TRQ7EJ0Y0V77HB1Z1PD1A'
ORDER BY p.name_ar;

SELECT pf.id AS payment_file_id, pf.status AS file_status,
       COUNT(pi.id) AS instruction_count,
       COUNT(*) FILTER (WHERE pi.status='normal') AS normal_instruction_count,
       COUNT(*) FILTER (WHERE pi.payment_file_id=pf.id) AS attached_instruction_count,
       SUM(pi.amount)::numeric(18,2) AS instruction_total_jod
FROM payment_file pf
LEFT JOIN payment_instruction pi ON pi.payment_file_id=pf.id
WHERE pf.id='01M42TRQ7EJ0Y0V77HB1Z1PD1A'
GROUP BY pf.id,pf.status;
