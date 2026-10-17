import type { MeasuredQueueKind } from '@tajwal/contracts'
import { registerQueueRechecks, type QueueRecheck } from '../../../operations/attendance/index.js'
import { advanceReconciliationGapRecheck } from './advance-reconciliation-gap.js'
import { advanceRecoveryRecheck } from './advance-recovery.js'
import { crossStatementDuplicateRecheck } from './cross-statement-duplicate.js'
import { cycleWindowBreachRecheck } from './cycle-window-breach.js'
import { negativeNetRecheck } from './negative-net.js'
import { negativeRestGapRecheck } from './negative-rest-gap.js'
import { taxBracketsMissingRecheck } from './tax-brackets-missing.js'
import { sickLeaveAttendanceConflictRecheck } from '../sick-leave-attendance-conflict.js'

/**
 * The payroll module's re-check per `measured` queue kind it owns (`QUEUE_KIND_LIFECYCLE`).
 * A new such kind does not compile until it has its entry here.
 */
const PAYROLL_QUEUE_RECHECKS = {
  negative_rest_gap: negativeRestGapRecheck,
  advance_recovery: advanceRecoveryRecheck,
  negative_net: negativeNetRecheck,
  tax_brackets_missing: taxBracketsMissingRecheck,
  advance_reconciliation_gap: advanceReconciliationGapRecheck,
  cross_statement_duplicate: crossStatementDuplicateRecheck,
  cycle_window_breach: cycleWindowBreachRecheck,
  sick_leave_attendance_conflict: sickLeaveAttendanceConflictRecheck,
} as const satisfies { readonly [K in MeasuredQueueKind<'payroll'>]: QueueRecheck }

export function registerPayrollQueueRechecks(): void {
  registerQueueRechecks('payroll', PAYROLL_QUEUE_RECHECKS)
}
