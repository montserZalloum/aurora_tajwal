import { attendanceApprovalHooks } from '../../../money/billing/index.js'
import { readAttendanceDayApprovalPredicate } from '../../../kernel/approval/index.js'
import type { AttendanceApprovalEvent } from '../../../money/billing/invoices/attendance-approval-hooks.js'

/** Workflow owns the single predicate and answers billing through its registered port. */
async function onAttendanceApproval(event: AttendanceApprovalEvent) {
  const rows = await readAttendanceDayApprovalPredicate(event.tx, {
    legalEntityId: event.legalEntityId,
    attendanceRecordIds: event.attendanceRecordIds,
  })
  return { rows }
}

export function registerAttendanceApprovalSubscriptions(): void {
  attendanceApprovalHooks.register('workflow_attendance_approval', onAttendanceApproval)
}
