BEGIN READ ONLY;
SELECT json_build_object(
  'database', current_database(),
  'julyPayrollRuns', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'),
  'julyPayslips', (SELECT count(*) FROM payslip WHERE period_ref='2026-07'),
  'allPayslipLines', (SELECT count(*) FROM payslip_line),
  'pendingAdjustmentRows', (SELECT count(*) FROM payslip_line WHERE adjustment_status='pending'),
  'julySettlements', (SELECT count(*) FROM settlement WHERE period_ref='2026-07'),
  'julyPaymentInstructions', (SELECT count(*) FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id WHERE s.period_ref='2026-07'),
  'julyAdvanceOwnerRows', (SELECT count(*) FROM person_month_deduction WHERE year_month='2026-07' AND line_type='advance_repayment'),
  'allPostedAdvanceInstallments', (SELECT count(*) FROM advance_installment WHERE posted_payslip_line_id IS NOT NULL),
  'julyBillingRuns', (SELECT count(*) FROM billing_run WHERE period='2026-07'),
  'julyCompleteBillingRuns', (SELECT count(*) FROM billing_run WHERE period='2026-07' AND status='complete'),
  'julyBillingLines', (SELECT count(*) FROM billing_line bl JOIN billing_run b ON b.id=bl.run_id WHERE b.period='2026-07')
)::text;
ROLLBACK;
