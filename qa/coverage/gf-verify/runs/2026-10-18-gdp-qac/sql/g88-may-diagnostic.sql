WITH target AS (
  SELECT a.id AS advance_id, ai.sequence AS installment_sequence, ai.amount, ai.due_period,
    ai.posted_payslip_line_id, ai.allocation_payroll_run_id, ai.allocation_period_ref,
    ai.allocation_pay_cycle_id, p.id AS person_id
  FROM advance a
  JOIN advance_installment ai ON ai.advance_id = a.id
  JOIN person p ON p.id = a.person_id
  WHERE a.voucher_no = 'QA-GDPC-G88-S002-ZERO-MAY-400'
), cycle AS (
  SELECT DISTINCT c.id, c.period_start, c.period_end
  FROM target t
  JOIN pay_cycle_participation pp ON pp.employment_contract_id = (
    SELECT ec.id FROM employment_contract ec WHERE ec.person_id = t.person_id ORDER BY ec.effective_from LIMIT 1
  )
  JOIN pay_cycle c ON c.id = pp.pay_cycle_id
  WHERE c.kind = 'free_date' AND c.period_start < DATE '2026-05-01' AND c.period_end >= DATE '2026-05-01'
), latest AS (
  SELECT pr.* FROM payroll_run pr JOIN cycle c ON c.id = pr.pay_cycle_id
  WHERE pr.version_kind = 'payment' ORDER BY pr.started_at DESC LIMIT 1
)
SELECT json_build_object(
  'database', current_database(),
  'alias', 'S002',
  'cycleCount', (SELECT count(*) FROM cycle),
  'cycle', (SELECT json_build_object('start', period_start::text, 'end', period_end::text) FROM cycle),
  'runs', (SELECT coalesce(json_agg(json_build_object('sequence', pr.sequence, 'kind', pr.version_kind,
    'status', pr.status, 'frozen', pr.frozen, 'started', pr.started_at::text, 'finished', pr.finished_at::text)
    ORDER BY pr.sequence), '[]'::json) FROM payroll_run pr JOIN cycle c ON c.id = pr.pay_cycle_id),
  'run', (SELECT json_build_object('sequence', sequence, 'status', status, 'frozen', frozen,
    'payslipCount', (SELECT count(*) FROM payslip WHERE payroll_run_id = latest.id)) FROM latest),
  'target', (SELECT json_build_object('amount', amount::text, 'duePeriod', due_period,
    'posted', posted_payslip_line_id IS NOT NULL,
    'ownerIsLatestRun', allocation_payroll_run_id = (SELECT id FROM latest),
    'ownerCycleIsMayCycle', allocation_pay_cycle_id = (SELECT id FROM cycle),
    'ownerSequence', (SELECT sequence FROM payroll_run WHERE id = allocation_payroll_run_id),
    'ownerPeriod', allocation_period_ref) FROM target),
  'targetRecoveryLines', (SELECT count(*) FROM target t
    JOIN advance_instalment_allocation_event e ON e.advance_id = t.advance_id AND e.sequence = t.installment_sequence
    JOIN payslip_line pl ON pl.id = e.payslip_line_id AND pl.line_type = 'advance_repayment'
    WHERE e.payroll_run_id = (SELECT id FROM latest)),
  'events', (SELECT coalesce(json_agg(json_build_object('type', e.event_type, 'period', e.period_ref,
    'targetPeriod', e.target_period_ref, 'amount', e.amount::text) ORDER BY e.occurred_at), '[]'::json)
    FROM target t JOIN advance_instalment_allocation_event e
      ON e.advance_id = t.advance_id AND e.sequence = t.installment_sequence),
  's002Slips', (SELECT coalesce(json_agg(json_build_object('net', s.net::text, 'gross', s.gross::text,
    'advanceLineCount', (SELECT count(*) FROM payslip_line pl WHERE pl.payslip_id = s.id AND pl.line_type = 'advance_repayment'))), '[]'::json)
    FROM payslip s JOIN latest l ON l.id = s.payroll_run_id JOIN target t ON t.person_id = s.person_id),
  's002LineTotals', (SELECT coalesce(json_agg(json_build_object('type', line_type, 'amount', amount::text, 'count', count)), '[]'::json)
    FROM (SELECT pl.line_type, sum(pl.amount) AS amount, count(*) AS count
      FROM payslip s JOIN latest l ON l.id = s.payroll_run_id JOIN target t ON t.person_id = s.person_id
      JOIN payslip_line pl ON pl.payslip_id=s.id GROUP BY pl.line_type) lines)
)::text;
