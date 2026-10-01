import type { AttendanceDayApproval } from '../../../kernel/approval/index.js'
import { ApprovalChainIncomplete, type AttendanceApprovalReasonCounts } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

export type AttendanceApprovalEvent = {
  /** The caller's transaction. Workflow joins it and never opens another transaction. */
  tx: Tx
  legalEntityId: string
  attendanceRecordIds: readonly string[]
}

export type AttendanceApprovalVerdict = {
  rows: AttendanceDayApproval[]
}

/**
 * Billing's boundary to the workflow-owned approval predicate. Invoice previews/issues,
 * billing runs, and correction paths all ask the same question through this registry.
 * Workflow is the only subscriber; billing never reads workflow tables directly.
 */
export const attendanceApprovalHooks = createHookRegistry<AttendanceApprovalEvent, AttendanceApprovalVerdict>(
  'billing_attendance_approval',
)

/**
 * Fail closed if WorkflowModule was not initialized or if its answer does not cover the
 * requested records exactly once. A missing subscriber can never turn attendance billable.
 */
export async function readAttendanceApprovals(
  event: AttendanceApprovalEvent,
): Promise<AttendanceDayApproval[]> {
  const expected = [...new Set(event.attendanceRecordIds)]
  if (expected.length === 0) return []

  const verdicts = await attendanceApprovalHooks.run({ ...event, attendanceRecordIds: expected })
  if (verdicts.length !== 1) {
    throw new Error(`billing_attendance_approval expected one workflow answer, received ${verdicts.length}`)
  }
  const rows = verdicts[0]!.rows
  const actual = new Set(rows.map((row) => row.attendance_record_id))
  if (actual.size !== rows.length || actual.size !== expected.length || expected.some((id) => !actual.has(id))) {
    throw new Error('billing_attendance_approval workflow answer did not cover the requested records exactly once')
  }
  return rows
}

export function summarizeIncompleteAttendanceApprovals(rows: readonly AttendanceDayApproval[]): {
  outstanding: AttendanceDayApproval[]
  reasonCounts: AttendanceApprovalReasonCounts
} {
  const outstanding = rows.filter((row) => !row.approved)
  const reasonCounts: AttendanceApprovalReasonCounts = {}
  for (const row of outstanding) {
    if (row.reason === 'approved') continue
    reasonCounts[row.reason] = (reasonCounts[row.reason] ?? 0) + 1
  }
  return { outstanding, reasonCounts }
}

export async function assertAttendanceApprovalsComplete(
  event: AttendanceApprovalEvent,
  options: { invoiceId?: string } = {},
): Promise<AttendanceDayApproval[]> {
  const rows = await readAttendanceApprovals(event)
  const summary = summarizeIncompleteAttendanceApprovals(rows)
  if (summary.outstanding.length > 0) {
    throw new ApprovalChainIncomplete({
      count: summary.outstanding.length,
      reasonCounts: summary.reasonCounts,
      ...options,
    })
  }
  return rows
}
