BEGIN READ ONLY;
SELECT 1 / (current_database() = 'tajwal_qa_gx_b1r2')::integer AS exact_database_guard;
SELECT json_build_object(
  'database', current_database(),
  'closedJulyFinancialFingerprints', json_build_object(
    'runId', '01M4V4X1JR3CQ85A155BFNQ49X',
    'slips', (SELECT md5(jsonb_agg(jsonb_build_array(p.id,p.payroll_run_id,p.net) ORDER BY p.id)::text)
      FROM payslip p WHERE p.payroll_run_id='01M4V4X1JR3CQ85A155BFNQ49X'),
    'lines', (SELECT md5(jsonb_agg(jsonb_build_array(pl.id,pl.payslip_id,pl.line_type,pl.amount) ORDER BY pl.id)::text)
      FROM payslip_line pl JOIN payslip p ON p.id=pl.payslip_id
      WHERE p.payroll_run_id='01M4V4X1JR3CQ85A155BFNQ49X'),
    'paymentInstructions', (SELECT md5(jsonb_agg(to_jsonb(pi) ORDER BY pi.id)::text)
      FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id WHERE s.period_ref='2026-07'),
    'cashFile', (SELECT md5(to_jsonb(pf)::text) FROM payment_file pf
      WHERE pf.id='01M4V6Y64J3MZ3ME81YKRHE516')),
  'julyCoverage', (SELECT json_build_object('contracts', count(*),
    'records', sum(records), 'classified', sum(classified), 'missing', sum(missing),
    'stale', sum(stale), 'halted', sum(halted), 'clientFinalPreserved', sum(client_final_preserved))
    FROM classification_coverage((SELECT array_agg(id) FROM employment_contract
      WHERE status='active' AND effective_from<=DATE '2026-07-31'
        AND (effective_to IS NULL OR effective_to>DATE '2026-07-01')),
      DATE '2026-07-01', DATE '2026-07-31')),
  'periods', (SELECT json_agg(json_build_object('month', year_month, 'status', status,
    'snapshotRunId', snapshot_run_id, 'reopenedCount', reopened_count) ORDER BY year_month)
    FROM accounting_period WHERE year_month IN ('2026-07', '2026-08')),
  'runs', (SELECT json_agg(json_build_object('month', ap.year_month, 'sequence', r.sequence,
    'kind', r.version_kind, 'status', r.status, 'frozen', r.frozen,
    'slips', (SELECT count(*) FROM payslip p WHERE p.payroll_run_id=r.id),
    'net', (SELECT sum(net)::text FROM payslip p WHERE p.payroll_run_id=r.id))
    ORDER BY ap.year_month, r.sequence) FROM payroll_run r
    JOIN accounting_period ap ON ap.id=r.accounting_period_id),
  'duplicateRunSequences', (SELECT count(*) FROM (SELECT accounting_period_id, version_kind, sequence
    FROM payroll_run GROUP BY accounting_period_id, version_kind, sequence HAVING count(*) > 1) d),
  'duplicateSlipRunContracts', (SELECT count(*) FROM (SELECT payroll_run_id, employment_contract_id
    FROM payslip GROUP BY payroll_run_id, employment_contract_id HAVING count(*) > 1) d),
  'duplicateActiveRecoveryOwners', (SELECT count(*) FROM (SELECT person_id, year_month, line_type
    FROM person_month_deduction WHERE status::text IN ('reserved', 'posted')
    GROUP BY person_id, year_month, line_type HAVING count(*) > 1) d),
  'pendingAdjustmentRows', (SELECT count(*) FROM payslip_line WHERE adjustment_status='pending'),
  'allPayslipLines', (SELECT count(*) FROM payslip_line),
  'julySettlements', (SELECT count(*) FROM settlement WHERE period_ref='2026-07'),
  'julyPaymentInstructions', (SELECT count(*) FROM payment_instruction pi
    JOIN settlement s ON s.id=pi.settlement_id WHERE s.period_ref='2026-07'),
  'julyPaymentFiles', (SELECT json_agg(json_build_object('id',id,'channel',channel,
    'status',status,'instructionCount',instruction_count,'total',total::text) ORDER BY generated_at,id)
    FROM payment_file WHERE scope_ref='2026-07'),
  'recoveryOwnerStatuses', (SELECT json_agg(json_build_object('month', year_month,
    'lineType', line_type, 'status', status, 'rows', rows)) FROM
    (SELECT year_month, line_type, status, count(*) AS rows FROM person_month_deduction
     GROUP BY year_month, line_type, status ORDER BY year_month, line_type, status) grouped),
  'postedAdvanceInstallments', (SELECT count(*) FROM advance_installment WHERE posted_payslip_line_id IS NOT NULL),
  'postedAdvancePointerDetails', (SELECT json_agg(json_build_object('advanceId', a.advance_id,
    'sequence', a.sequence, 'duePeriod', a.due_period, 'amount', a.amount::text,
    'lineId', a.posted_payslip_line_id) ORDER BY a.due_period, a.sequence)
    FROM advance_installment a WHERE a.posted_payslip_line_id IS NOT NULL),
  'advanceLinesByRun', (SELECT json_agg(json_build_object('lineId', pl.id,
    'runId', r.id, 'kind', r.version_kind, 'sequence', r.sequence, 'amount', pl.amount::text,
    'isCurrentInstallmentPointer', EXISTS(SELECT 1 FROM advance_installment a WHERE a.posted_payslip_line_id=pl.id))
    ORDER BY r.started_at, pl.id) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
    JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE pl.line_type='advance_repayment'),
  'invalidPostedAdvancePointers', (SELECT count(*) FROM advance_installment a
    LEFT JOIN payslip_line pl ON pl.id=a.posted_payslip_line_id
    WHERE a.posted_payslip_line_id IS NOT NULL AND pl.id IS NULL),
  'julyBillingRuns', (SELECT count(*) FROM billing_run WHERE period='2026-07'),
  'julyBillingLines', (SELECT count(*) FROM billing_line bl
    JOIN billing_run b ON b.id=bl.run_id WHERE b.period='2026-07')
)::text;
ROLLBACK;
