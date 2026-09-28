import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * Fired inside the approval (or revocation) transaction of a coverage exception, AFTER the
 * roster refresh and the classification rerun, with the EXACT dates whose effective roster
 * changed. `surfaces/workflow` subscribes (`subscriptions/edits.ts`) and reopens the touched
 * APPROVED attendance days — the same reaction a flip gets (FR-ROS-6), scoped to these dates
 * instead of «from the effective date onward», because a coverage exception is bounded.
 *
 * A separate registry from `flipHooks` for the reason that one is separate from
 * `ApprovalReopenSource`: its event means something different (a bounded date set, not an
 * open-ended «from»), and one registry carrying two meanings is how a subscriber reopens
 * the wrong days. The arrow stays workflow → rostering (CONVENTIONS §1).
 */
export type RosterDaysChangedEvent = {
  tx: Tx
  legalEntityId: string
  contractId: string
  personId: string
  actorId: string
  /** Exactly the dates whose effective roster changed — never a range to extrapolate. */
  dates: readonly string[]
  /** Why, for the approval timeline: `coverage_exception` or `assignment_edit`. */
  reason: 'coverage_exception' | 'assignment_edit'
}

export const rosterDaysChangedHooks = createHookRegistry<RosterDaysChangedEvent>('rostering_days_changed')
