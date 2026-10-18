import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { payrollPeriodListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { queueKind } from '../attendance/enums.js'
import { accountingPeriodStatus, payrollRunStatus, payslipHaltReason } from './enums.js'
import { attendanceApprovalReasonSchema } from '../workflow/attendance-approval.js'

export { attendanceApprovalReasonSchema, type AttendanceApprovalReason } from '../workflow/attendance-approval.js'

/**
 * `GET /payroll/periods` and the propose/approve/reopen close path (spec §4, §2.17).
 *
 * The matrix row carries the blocking items BY KIND WITH OWNER (A-19) and the target-day
 * ALERT (never a lock, §5.5.9). `POST .../propose-close` · `approve-close` · `reopen`
 * take `{reason_code_id?, note?}` and return 409 `BlockingItems` (the list) or 409
 * `SameActor` (approve by the proposer).
 */

/** `GET /payroll/periods?site=&from=&to=` (spec §4, P-1). */
export const payrollPeriodsQuerySchema = z.strictObject({
  site: id.optional(),
  from: periodString.optional(),
  to: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type PayrollPeriodsQuery = z.infer<typeof payrollPeriodsQuerySchema>

/** One blocking kind in the close gate: how many open items and whose they are (A-19). */
export const payrollPeriodBlockingSchema = z.strictObject({
  kind: queueKind,
  owner_role: z.string().min(1),
  /** Nullable when the configured role was deleted after the queue item was created. */
  owner_role_name_ar: z.string().min(1).nullable().optional(),
  /** One queue subject is projected so the aggregate remains actionable without opening the queue. */
  subject: z.string().min(1).nullable().optional(),
  count: z.int().nonnegative(),
})
export type PayrollPeriodBlocking = z.infer<typeof payrollPeriodBlockingSchema>

/** One `department × month` cell of P-1. */
export const payrollPeriodRowSchema = z.strictObject({
  /** PD-400: null until the department-month's first run creates its row. */
  accounting_period_id: id.nullable(),
  department_id: id,
  year_month: periodString,
  status: accountingPeriodStatus,
  blocking: z.array(payrollPeriodBlockingSchema),
  /** NULL = the period has no target day set (the alert is only raised when it has one). */
  target_day: z.int().min(1).max(28).nullable(),
  days_late: z.int().nonnegative(),
  alert: z.boolean(),
  /** The latest payment run's status before the separate freeze / settlement / close workflow. */
  payment_run_status: payrollRunStatus.nullable().optional(),
})
export type PayrollPeriodRow = z.infer<typeof payrollPeriodRowSchema>

export const payrollPeriodsResponseSchema = z.strictObject({
  rows: z.array(payrollPeriodRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: payrollPeriodListTotalsSchema,
  /**
   * R02-008: the earliest month P-1/P-2 may navigate to — the earlier of the entity's
   * first `accounting_period` and the month of its first `attendance_record.entry_date`,
   * i.e. the earliest month that holds payroll-relevant data (a parallel-run /
   * late-catch-up month with attendance but no period row included). NOT the OT gate
   * date, which PD-13 puts at go-live, after the parallel-run months. Falls back to the
   * current month − 2 when neither source has a row.
   */
  earliest_year_month: periodString.nullable().optional(),
})
export type PayrollPeriodsResponse = z.infer<typeof payrollPeriodsResponseSchema>

/** `POST /payroll/periods/{id}/propose-close` (spec §4). */
export const proposeClosePeriodSchema = z.strictObject({
  reason_code_id: id.nullable().default(null),
  note: z.string().max(1000).nullable().default(null),
})
export type ProposeClosePeriodInput = z.infer<typeof proposeClosePeriodSchema>

/** `POST /payroll/periods/{id}/approve-close` — a DIFFERENT actor (spec §2.17). */
export const approveClosePeriodSchema = z.strictObject({
  reason_code_id: id.nullable().default(null),
  note: z.string().max(1000).nullable().default(null),
})
export type ApproveClosePeriodInput = z.infer<typeof approveClosePeriodSchema>

/** `POST /payroll/periods/{id}/reopen` — top permission + a reason code (spec §2.17). */
export const reopenPeriodSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type ReopenPeriodInput = z.infer<typeof reopenPeriodSchema>

/**
 * `POST /payroll/periods/{id}/withdraw-close` (E2E-009) — a `proposed` month goes back to
 * `open` (or `reopened`) so payroll can be re-run: the proposer withdraws, or the approver
 * sends it back. A reason is mandatory — a `reason_code_id` or a note.
 */
export const withdrawClosePeriodSchema = z
  .strictObject({
    reason_code_id: id.nullable().default(null),
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .superRefine((body, ctx) => {
    if (!body.reason_code_id && !body.note) {
      ctx.addIssue({ code: 'custom', message: 'a reason_code_id or a note is required', path: ['note'] })
    }
  })
export type WithdrawClosePeriodInput = z.infer<typeof withdrawClosePeriodSchema>

export const closePeriodResponseSchema = z.strictObject({
  period_id: id,
  status: accountingPeriodStatus,
})
export type ClosePeriodResponse = z.infer<typeof closePeriodResponseSchema>

/**
 * PD-656 (F-1): department-days whose workflow-owned approval predicate is false. A
 * payment run still computes every classified day; payment start/freeze and close refuse
 * while any sheet remains incomplete. Not a queue kind and never overridable.
 */
export const UNAPPROVED_DAYS_BLOCKER = 'unapproved_days' as const
export const closeBlockerKind = z.union([queueKind, z.literal(UNAPPROVED_DAYS_BLOCKER)])
export type CloseBlockerKind = z.infer<typeof closeBlockerKind>

const unapprovedReasonCountsSchema = z.strictObject({
  unsigned: z.int().nonnegative().optional(),
  no_sheet: z.int().nonnegative().optional(),
  in_chain: z.int().nonnegative().optional(),
  returned: z.int().nonnegative().optional(),
  no_chain: z.int().nonnegative().optional(),
  no_department: z.int().nonnegative().optional(),
  changed_after_approval: z.int().nonnegative().optional(),
  changed_since_run_start: z.int().nonnegative().optional(),
})

const unapprovedReasonOwnersSchema = z.strictObject({
  unsigned: z.string().min(1).optional(),
  no_sheet: z.string().min(1).optional(),
  in_chain: z.string().min(1).optional(),
  returned: z.string().min(1).optional(),
  no_chain: z.string().min(1).optional(),
  no_department: z.string().min(1).optional(),
  changed_after_approval: z.string().min(1).optional(),
  changed_since_run_start: z.string().min(1).optional(),
})

const unapprovedReasonPermissionsSchema = z.strictObject({
  unsigned: z.string().min(1).optional(),
  no_sheet: z.string().min(1).optional(),
  in_chain: z.string().min(1).optional(),
  returned: z.string().min(1).optional(),
  no_chain: z.string().min(1).optional(),
  no_department: z.string().min(1).optional(),
  changed_after_approval: z.string().min(1).optional(),
  changed_since_run_start: z.string().min(1).optional(),
})

/** One blocked department-day sheet, retaining legacy person fields for wire compatibility. */
export const unapprovedDaySchema = z.strictObject({
  attendance_record_id: id,
  person_name_ar: z.string().nullable(),
  job_no: z.string().nullable(),
  entry_date: dateString,
  /** Legacy display alias now carries the canonical approval reason. */
  status: z.string().min(1),
  department_id: id.nullable().optional(),
  department_name_ar: z.string().nullable().optional(),
  /** The client of the department (PD-720 §6): the link into the chain screen names it. */
  client_id: id.nullable().optional(),
  client_name_ar: z.string().nullable().optional(),
  daily_sheet_id: id.nullable(),
  reason: attendanceApprovalReasonSchema,
  worker_count: z.int().nonnegative().optional(),
  current_station_id: id.nullable(),
  current_station_since: z.string().nullable(),
  current_station_name_ar: z.string().nullable(),
  /** Legacy alias kept for clients already displaying the holding station. */
  station_name_ar: z.string().nullable(),
  /** The per-reason owner; no-chain days belong to workflow.approval_chain.update. */
  reason_owner_role: z.string().min(1),
  reason_owner_permission: z.string().min(1).nullable().optional(),
})
export type UnapprovedDay = z.infer<typeof unapprovedDaySchema>

/** 409 detail for propose/approve: the blocking items, each with its open queue item. */
export const blockingItemsSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      kind: closeBlockerKind,
      owner_role: z.string().min(1),
      owner_permission: z.string().min(1).nullable().optional(),
      owner_role_name_ar: z.string().min(1).nullable().optional(),
      subject: z.string().min(1).nullable().optional(),
      queue_item_id: id,
      /**
       * E2E-008: set on a HALTED SLIP's entry — the slip's own `halt_reason`. `kind` is then
       * only the queue kind the owner/SLA is resolved from, and names the cause only when
       * the reason has a queue kind of its own (e.g. `ss_pot_missing` has none).
       */
      halt_reason: payslipHaltReason.nullable().optional(),
      /** PD-656: on the `unapproved_days` entry — how many department-day sheets are pending. */
      day_count: z.int().nonnegative().optional(),
      /** PD-656: counts by approval reason and each reason's owning role. */
      reason_counts: unapprovedReasonCountsSchema.optional(),
      reason_owners: unapprovedReasonOwnersSchema.optional(),
      reason_permissions: unapprovedReasonPermissionsSchema.optional(),
      /** PD-656: the first 50 blocked sheets, oldest first. */
      days: z.array(unapprovedDaySchema).optional(),
    }),
  ),
})
export type BlockingItems = z.infer<typeof blockingItemsSchema>

/**
 * P-11 readiness beyond queue blockers: the latest payment run must be frozen, every
 * positive payable slip settled, and each resulting instruction present in a current file.
 */
export const closeWorkflowReadinessSchema = z.strictObject({
  latest_payment_run_id: id.nullable(),
  latest_payment_run_status: payrollRunStatus.nullable(),
  unsettled_slip_count: z.int().nonnegative(),
  unready_instruction_count: z.int().nonnegative(),
  state: z.enum([
    'missing_run',
    'allowance_stale',
    'input_changed_after_freeze',
    'transmitted_difference_pending',
    'run_not_frozen',
    'settlement_pending',
    'disbursement_pending',
    'ready',
  ]),
  input_change_at: instantString.nullable().optional(),
  input_change_kind: z.enum(['allowance', 'leave_correction']).nullable().optional(),
  reason: z.string().min(1).optional(),
  open_transmitted_difference_count: z.int().nonnegative().optional(),
  /** Latest monthly or free-date-cycle sequence ids whose differences apply to this half. */
  transmitted_difference_run_ids: z.array(id).optional(),
  ready: z.boolean(),
})
export type CloseWorkflowReadiness = z.infer<typeof closeWorkflowReadinessSchema>

/** 409 detail when the approver is the proposer (§7.3 segregation). */
export const sameActorSchema = z.strictObject({
  period_id: id,
  actor_id: id,
})
export type SameActor = z.infer<typeof sameActorSchema>
