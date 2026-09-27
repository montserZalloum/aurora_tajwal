import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'
import type { PeriodRow } from './support.js'

/**
 * P6-T11b — payroll's OWN registry for the close (CONVENTIONS §1: the arrow is
 * `WFL → PAY`, never the reverse). `periods.service.ts` (`proposeClose`/`approveClose`/
 * `reopen`) used to import `createChainService`/`createClosePolicyService`/
 * `createNotificationRouter`/`isShippedDefaultClosePolicy` from `surfaces/workflow`
 * directly — a `money/payroll` → `surfaces/workflow` import, the wrong direction. That
 * inline policy-role check, the `approval_action(subject_kind = 'accounting_period')`
 * row, and the `close_state_change` notification now live in `surfaces/workflow/
 * subscriptions/close.ts`, which registers on THIS registry — the identical shape
 * `operations/attendance`'s `attendanceRecordWriteHooks` (`records/write-hooks.ts`,
 * P4-FIX-12a) and `operations/rostering`'s `flipHooks` (`flip/reopen-hooks.ts`,
 * P6-T04) already use for the same reason.
 *
 * `before_propose`/`before_approve` run BEFORE the period's own status/segregation
 * checks are acted on and BEFORE any write — a subscriber may THROW a `DomainError`
 * (the policy refusal) and `periods.service.ts` lets it propagate, writing nothing.
 * `after_propose`/`after_approve`/`after_withdraw` (E2E-009)/`after_reopen` run INSIDE the same transaction,
 * immediately after the period's own `UPDATE accounting_period`, so the
 * `approval_action` row and the notification are part of the same commit-or-rollback
 * unit as the close itself.
 *
 * `reasonCodeId` travels on every event (the `before_*` phases carry the input's own
 * reason code where the caller supplied one; reopen's is NOT optional — spec's
 * `reopenPeriodSchema` already requires it) so a subscriber never needs to re-derive it.
 */
export type CloseHookPhase =
  | 'before_propose'
  | 'after_propose'
  | 'before_approve'
  | 'after_approve'
  | 'after_withdraw'
  | 'after_reopen'

export type CloseHookEvent = {
  phase: CloseHookPhase
  period: PeriodRow
  actor: WriteContext
  /** The service's own transaction — the hook joins it, never opens one. */
  tx: Tx
  reasonCodeId?: string | null
  /** E2E-009: a withdraw's free-text reason, carried to its `approval_action` row. */
  note?: string | null
}

export const closeHooks = createHookRegistry<CloseHookEvent, void>('payroll_close')
