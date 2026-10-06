import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * Classification's rule activation hook (F3, classification freshness, 30 Sep 2026).
 *
 * `activate()` owns the atomic change to the active rule set, but the kernel must not
 * import `operations/*`. The kernel declares this hook and the classification module
 * registers its consumer, following the attendance writer hook pattern.
 *
 * Real activation runs in `mode: 'enqueue'`: the consumer inserts one durable request per
 * affected live department-month (or contract-month when the record has no department) in
 * `event.tx`. Proposed and closed months are counted as skipped. The rule change and those
 * requests commit together; classification and PD-563 re-pay happen later in the request
 * drainer. The result reports queued scopes and skipped-period counts into the audit event
 * and activation response.
 *
 * `mode: 'preview'` is the dry-run-only compatibility path. It keeps the former synchronous
 * effects inside the preview's rolled-back transaction so the preview remains informative
 * without queuing durable work or changing live data.
 */

/** What an activation publishes to its consumers, inside the activation's transaction. */
export type RuleSetActivationEvent = {
  /** The activation's own transaction — a consumer joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  ruleSetId: string
  ruleSetKind: string
  effectiveFrom: string
  activatedBy: string
  realm: 'staff' | 'external' | null
  /** Real activations enqueue; dry-run preview keeps the rolled-back synchronous effects. */
  mode: 'enqueue' | 'preview'
}

/** The work a real activation durably queued for the background drainer. */
export type RuleActivationQueueSummary = {
  departmentMonthsQueued: number
  contractMonthsQueued: number
  proposedPeriodsSkipped: number
  closedPeriodsSkipped: number
}

/** The old synchronous result retained only inside a rolled-back dry-run preview. */
export type RuleActivationPreviewSummary = {
  /** Attendance records whose `payable_seconds` this activation recomputed (rounding/grace). */
  recordsRepaid: number
  /** Completed client-final attendance records preserved during the hypothetical refresh. */
  clientFinalDaysSkipped: number
  /** Attendance records whose `day_classification` this activation actually changed. */
  recordsReclassified: number
  /** Distinct (department, month) accounting periods this activation touched, open. */
  openPeriodsAffected: number
  /** Distinct (department, month) accounting periods this activation left untouched, closed. */
  closedPeriodsSkipped: number
  /** Distinct proposed periods left untouched until their close proposal is withdrawn. */
  proposedPeriodsSkipped: number
}

export type RuleActivationQueuedScope = {
  requestId: string
  scopeKind: 'department' | 'contract'
  scopeRef: string
  period: string
}

/** Results differ so a real activation reports requests and a preview reports hypothetical runs. */
export type RuleActivationHookResult =
  | {
      mode: 'enqueue'
      queuedScopes: readonly RuleActivationQueuedScope[]
      reprocessing: RuleActivationQueueSummary
    }
  | {
      mode: 'preview'
      runIds: readonly string[]
      reprocessing: RuleActivationPreviewSummary
    }

export const ruleSetActivationHooks = createHookRegistry<
  RuleSetActivationEvent,
  RuleActivationHookResult
>('rule_set_activation')
