import { DOMAIN_ERROR_CODES, DomainError, type FixedReportResult } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { runExceptionsLedger, runHireDateCoverage, runSsCoverageExceptions, runCrossStatementDuplicates,
  runMonthlyStatement, runPayslipStatement } from './read-model-runners.js'
import { runAuditTimeline, runAdvancesReconciliation, runCleaningReport, runCoverageCommitment,
  runEosAccrual, runOpeningBalanceReconciliation, runPayrollVersionDiff, runProfitability,
  runRosterVariance, runSpecialPeriodGap } from './service-runners.js'

type Runner = (params: Record<string, unknown>, ctx: ScopeContext) => Promise<FixedReportResult>

const RUNNERS: Readonly<Record<string, Runner>> = {
  profitability: runProfitability,
  roster_variance: runRosterVariance,
  special_period_gap: runSpecialPeriodGap,
  exceptions_ledger: runExceptionsLedger,
  ss_coverage_exceptions: runSsCoverageExceptions,
  advances_reconciliation: runAdvancesReconciliation,
  opening_balance_reconciliation: runOpeningBalanceReconciliation,
  cleaning_report: runCleaningReport,
  cross_statement_duplicates: runCrossStatementDuplicates,
  payroll_version_diff: runPayrollVersionDiff,
  coverage_commitment: runCoverageCommitment,
  hire_date_coverage: runHireDateCoverage,
  eos_accrual: runEosAccrual,
  payslip_statement: runPayslipStatement,
  audit_timeline: runAuditTimeline,
  monthly_statement: runMonthlyStatement,
}

export function createFixedReportRegistryImpl() {
  return {
    keys(): readonly string[] {
      return Object.keys(RUNNERS)
    },

    run(key: string, params: Record<string, unknown>, ctx: ScopeContext): Promise<FixedReportResult> {
      const normalizedKey = key.replaceAll('-', '_')
      const runner = RUNNERS[normalizedKey]
      if (!runner) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'التقرير الثابت غير معروف',
          messageEn: `unknown fixed report ${key}`,
          details: { key },
        })
      }
      return runner(params, ctx)
    },
  }
}
