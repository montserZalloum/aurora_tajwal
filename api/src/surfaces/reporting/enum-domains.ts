/** Closed domains for semantic fields backed by database CHECK constraints. */
export const STATIC_ENUM_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  'person.gender': ['male', 'female'],
  'person.employee_status': ['draft', 'probation', 'active', 'suspended', 'archived'],
  'employment_contract.attendance_type': ['شهري', 'شفتات', 'يوميات', 'مقطوع'],
  'payslip.version_kind': ['audit', 'post_audit', 'payment'],
  'payslip.payslip_status': ['computed', 'halted', 'approved', 'settled', 'held'],
  'billing_line.hour_class': ['regular', 'overtime', 'overtime_holiday', 'rest_pay', 'holiday_unworked', 'non_labor'],
  'billing_line.uom': ['hour', 'month', 'unit'],
  'billing_line.status': ['draft', 'held', 'invoiced', 'void'],
  'advance.status': ['requested', 'under_review', 'approved', 'disbursed', 'completed', 'rejected', 'cancelled'],
  'exception_ledger.kind': ['applied', 'reversal'],
  'fixed:exceptions_ledger.kind': ['applied', 'reversal'],
  'profitability.scope_kind': ['commercial_contract', 'work_package', 'client', 'site', 'department'],
  'fixed:ss_coverage_exceptions.coverage_basis': [
    'monthly_salaried', 'daily_threshold_met', 'first_month_below_16', 'below_threshold', 'not_enrolled', 'enrolled_override',
  ],
  'fixed:ss_coverage_exceptions.pot_warning': ['none', 'pot_below_actual', 'pot_above_actual', 'pot_above_ceiling'],
  'fixed:eos_accrual.reason': ['no_active_contract', 'eos_wage_base_unsupported', 'not_computed'],
  eos_accrual_reason: ['no_active_contract', 'eos_wage_base_unsupported', 'not_computed'],
  'fixed:cross_statement_duplicates.kind': ['cross_statement_duplicate'],
  'fixed:cross_statement_duplicates.severity': ['info', 'normal', 'high', 'critical'],
  'fixed:payslip_statement.version_kind': ['audit', 'post_audit', 'payment'],
  'fixed:payslip_statement.line_type': [
    'basic', 'rest_entitlement', 'holiday_allowance', 'overtime', 'rest_day_work', 'holiday_work',
    'allowance_general', 'allowance_personal', 'allowance_purpose', 'bonus', 'leave_pay', 'difference_positive',
    'difference_negative', 'advance_repayment', 'penalty', 'ss_employee', 'ss_employer_display', 'income_tax',
    'eos_accrual', 'settlement_component', 'transfer_in', 'transfer_out',
  ],
}

export function staticEnumSourceFor(root: string, key: string): string | null {
  const source = `${root}.${key}`
  return Object.hasOwn(STATIC_ENUM_DOMAINS, source) ? source : null
}
