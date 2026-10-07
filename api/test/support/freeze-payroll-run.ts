import type { WriteContext } from '../../src/platform/db/repository.js'
import { unapprovedDaysBlockerForPeriodRun } from '../../src/money/payroll/close/support.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { withTransaction } from '../../src/platform/db/tx.js'
import { ownerPool } from '../setup.js'

/** Keep test journeys on the same reasoned, audited freeze transition as P-2. */
export const FINAL_PAYMENT_RUN_FREEZE_REASON = 'اعتماد النسخة النهائية قبل التسوية'

/** Mirror payment-run start's approval-basis capture for a completed fixture run. */
export async function capturePaymentRunApprovalBasisForTest(runId: string): Promise<void> {
  const { rows } = await ownerPool().query<{
    legal_entity_id: string
    department_id: string
    year_month: string
  }>(
    `SELECT ap.legal_entity_id, ap.department_id, trim(ap.year_month::text) AS year_month
       FROM payroll_run pr JOIN accounting_period ap ON ap.id = pr.accounting_period_id
      WHERE pr.id = $1 AND pr.version_kind = 'payment'`,
    [runId],
  )
  const period = rows[0]
  if (!period) throw new Error(`capturePaymentRunApprovalBasisForTest: no payment run period for ${runId}`)
  const blocker = await withTransaction((tx) => unapprovedDaysBlockerForPeriodRun(tx, {
    legalEntityId: period.legal_entity_id,
    departmentId: period.department_id,
    yearMonth: period.year_month,
    runId,
    basisMode: 'capture',
  }))
  if (blocker) {
    throw new Error(`capturePaymentRunApprovalBasisForTest: ${blocker.kind} prevents a completed fixture run`)
  }
}

export async function freezePaymentRunForTest(runId: string, ctx: WriteContext) {
  return createPayrollRunService().freeze(runId, { reason: FINAL_PAYMENT_RUN_FREEZE_REASON }, ctx)
}
