import {
  DOMAIN_ERROR_CODES,
  DomainError,
} from '@tajwal/contracts'
import { createAuthService, type ScopeContext } from '../../kernel/iam/index.js'
import { SERVED_REPORT_ROOTS } from './roots.js'

export { SERVED_REPORT_ROOTS } from './roots.js'

/** Root reads include T11 service-backed fixed runners even when they have no rm_ view. */
export const ROOT_READ_PERMISSION = {
  person: 'identity.person.read',
  employment_contract: 'identity.contract.read',
  attendance_day: 'attendance.attendance_record.read',
  classified_day: 'payroll.ss.read',
  payslip: 'payroll.payslip.read',
  billing_line: 'billing.billing_sheet.read',
  advance: 'payroll.advance.read',
  exception_ledger: 'reporting.exception.read',
  profitability: 'billing.profitability.read',
  coverage_commitment: 'billing.coverage.read',
  roster_assignment: 'rostering.assignment.read',
  'fixed:profitability': 'billing.profitability.read',
  'fixed:roster_variance': 'rostering.variance.read',
  'fixed:special_period_gap': 'billing.profitability.read',
  'fixed:exceptions_ledger': 'reporting.exception.read',
  'fixed:ss_coverage_exceptions': 'payroll.ss.read',
  'fixed:advances_reconciliation': 'payroll.advance.read',
  'fixed:opening_balance_reconciliation': 'payroll.opening_balance.manage',
  'fixed:cleaning_report': 'attendance.import.run',
  'fixed:cross_statement_duplicates': 'payroll.payslip.read',
  'fixed:payroll_version_diff': 'payroll.run.read',
  'fixed:coverage_commitment': 'billing.coverage.read',
  'fixed:hire_date_coverage': 'identity.person.read',
  'fixed:eos_accrual': 'payroll.eos.read',
  'fixed:payslip_statement': 'payroll.payslip.read',
  'fixed:audit_timeline': 'audit.audit_event.read',
  'fixed:monthly_statement': 'payroll.payslip.read',
} as const satisfies Readonly<Record<string, string>>

export function rootView(root: string): string {
  if (!SERVED_REPORT_ROOTS.has(root)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'جذر التقرير غير معروف',
      messageEn: `unknown report root ${root}`,
      details: { root },
    })
  }
  return root.startsWith('fixed:') ? `rm_fixed_${root.slice('fixed:'.length)}` : `rm_${root}`
}

export function ensureRootPermission(root: string, ctx: ScopeContext): void {
  // Fixed service-backed runners have a permission root but no query-builder view (A-11).
  if (!Object.hasOwn(ROOT_READ_PERMISSION, root)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'جذر التقرير غير معروف',
      messageEn: `unknown report root ${root}`,
      details: { root },
    })
  }
  const permission = ROOT_READ_PERMISSION[root as keyof typeof ROOT_READ_PERMISSION]
  if (!permission) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'جذر التقرير غير معروف',
      messageEn: `unknown report root ${root}`,
      details: { root },
    })
  }
  if (!createAuthService().can(ctx.principal, permission)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: `report root ${root} requires ${permission}`,
      details: { root, permission },
    })
  }
}
