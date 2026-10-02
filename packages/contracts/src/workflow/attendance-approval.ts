import { z } from 'zod'

/** Reasons shared by attendance approval gates and their billing/payroll summaries. */
export const attendanceApprovalReasonSchema = z.enum([
  'unsigned',
  'no_sheet',
  'in_chain',
  'returned',
  'no_chain',
  'no_department',
  'changed_after_approval',
  'changed_since_run_start',
  'approved',
])
export type AttendanceApprovalReason = z.infer<typeof attendanceApprovalReasonSchema>

export const attendanceApprovalReasonCountsSchema = z.partialRecord(
  attendanceApprovalReasonSchema.exclude(['approved']),
  z.int().nonnegative(),
)
export type AttendanceApprovalReasonCounts = z.infer<typeof attendanceApprovalReasonCountsSchema>
