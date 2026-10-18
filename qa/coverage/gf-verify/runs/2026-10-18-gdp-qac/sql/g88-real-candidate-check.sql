WITH due AS (
  SELECT a.id AS advance_id, a.person_id, ai.sequence, ai.amount
  FROM advance a
  JOIN advance_installment ai ON ai.advance_id = a.id
  WHERE a.status = 'disbursed'
    AND ai.due_period = '2026-05'
    AND ai.cancelled_at IS NULL
    AND ai.posted_payslip_line_id IS NULL
), candidate_contracts AS (
  SELECT d.advance_id, d.sequence, d.amount, ec.effective_from, ec.effective_to,
    ec.attendance_type, ec.pay_rate_kind, ec.pay_rate
  FROM due d
  JOIN employment_contract ec ON ec.person_id = d.person_id
  WHERE ec.effective_from <= DATE '2026-05-01'
    AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-06-30')
)
SELECT json_build_object(
  'unpaidMayDueCount', (SELECT count(*) FROM due),
  'peopleWithOneContractCoveringMayAndJune', (SELECT count(DISTINCT advance_id) FROM candidate_contracts),
  'candidates', coalesce((
    SELECT json_agg(json_build_object(
      'alias', 'MAY-DUE-' || sequence,
      'amount', amount::text,
      'contractFrom', effective_from::text,
      'contractTo', effective_to::text,
      'attendanceType', attendance_type,
      'payRateKind', pay_rate_kind,
      'payRate', pay_rate::text
    ) ORDER BY sequence)
    FROM candidate_contracts
  ), '[]'::json)
)::text;

SELECT json_build_object(
  'alias', 'S002',
  'contracts', coalesce(json_agg(json_build_object(
    'from', effective_from::text,
    'to', effective_to::text,
    'status', status,
    'attendanceType', attendance_type,
    'payRateKind', pay_rate_kind,
    'payRate', pay_rate::text
  ) ORDER BY effective_from), '[]'::json)
)::text
FROM employment_contract ec
WHERE ec.person_id = (SELECT person_id FROM advance WHERE voucher_no = 'QA-SHUT0405-ADV-S002');
