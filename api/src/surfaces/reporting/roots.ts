/** R-11 roots whose report query is backed by a Phase 8 read-model view. */
export const SERVED_REPORT_ROOTS = new Set<string>([
  'person', 'employment_contract', 'attendance_day', 'classified_day', 'payslip',
  'billing_line', 'advance', 'exception_ledger', 'profitability',
  'coverage_commitment', 'roster_assignment',
  'fixed:exceptions_ledger', 'fixed:ss_coverage_exceptions', 'fixed:hire_date_coverage',
  'fixed:cross_statement_duplicates', 'fixed:eos_accrual',
  'fixed:payslip_statement', 'fixed:monthly_statement',
])

/** Fixed report keys backed by existing services rather than an rm_* view. */
export const SERVICE_BACKED_FIXED_ROOTS = new Set<string>([
  'fixed:profitability', 'fixed:roster_variance', 'fixed:special_period_gap',
  'fixed:advances_reconciliation', 'fixed:opening_balance_reconciliation',
  'fixed:cleaning_report', 'fixed:payroll_version_diff', 'fixed:coverage_commitment',
  'fixed:audit_timeline',
])
