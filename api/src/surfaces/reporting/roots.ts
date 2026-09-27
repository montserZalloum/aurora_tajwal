/** R-11 roots whose report query is backed by a Phase 8 read-model view. */
export const SERVED_REPORT_ROOTS = new Set<string>([
  'person', 'employment_contract', 'attendance_day', 'classified_day', 'payslip',
  'billing_line', 'advance', 'exception_ledger', 'profitability',
  'coverage_commitment', 'roster_assignment',
  'fixed:exceptions_ledger', 'fixed:ss_coverage_exceptions', 'fixed:hire_date_coverage',
  'fixed:cross_statement_duplicates', 'fixed:eos_accrual',
  'fixed:payslip_statement', 'fixed:monthly_statement',
])
