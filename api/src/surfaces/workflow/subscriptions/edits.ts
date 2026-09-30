import {
  attendanceRecordWriteHooks,
  type AttendanceRecordWriteEvent,
} from '../../../operations/attendance/index.js'
import {
  flipHooks,
  rosterDaysChangedHooks,
  type FlipReopenEvent,
  type RosterDaysChangedEvent,
} from '../../../operations/rostering/index.js'

/**
 * Attendance edits no longer reopen or resubmit worker-day approval rows.
 * TODO(PD-658): phase 4 replaces this no-op with sheet fingerprint comparison,
 * a changed_after_submit event, and the sheet-level reconciliation policy.
 */
function deferAttendanceApprovalChangeReconciliationToPhase4(
  event: AttendanceRecordWriteEvent | FlipReopenEvent | RosterDaysChangedEvent,
): void {
  void event
}

export function registerEditReopenSubscriptions(): void {
  attendanceRecordWriteHooks.register('workflow_reopen_on_edit', async (event) => {
    if (event.adjustment) deferAttendanceApprovalChangeReconciliationToPhase4(event)
  })
  flipHooks.register('workflow_reopen_on_flip', async (event) => {
    deferAttendanceApprovalChangeReconciliationToPhase4(event)
  })
  rosterDaysChangedHooks.register('workflow_reopen_on_roster_days', async (event) => {
    deferAttendanceApprovalChangeReconciliationToPhase4(event)
  })
}
