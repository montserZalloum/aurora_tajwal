import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'
import { payrollPeriodListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { queueKind } from '../attendance/enums.js'
import { accountingPeriodStatus, payrollRunStatus, payslipHaltReason } from './enums.js'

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
  /**
   * E2E-008: approve-close freezes a `completed`/`frozen` payment run and refuses 409
   * `no_payment_run` without one. This is the status of that run when one exists, else the
   * latest payment run's status (e.g. `halted`), else null (no payment run yet).
   */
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
 * PD-624 (answers Q-P6-1): person-days of the period whose `attendance_record.payroll_eligible`
 * is false — the holding approval stations up to payroll intake have not all approved (the
 * client is never one of them, FR-WFL-4). The run still computes them; the close and the
 * payment run's freeze refuse while any remain. Not a queue kind: no queue item, no SLA row,
 * and no override — the days are approved, not waved through.
 */
export const UNAPPROVED_DAYS_BLOCKER = 'unapproved_days' as const
export const closeBlockerKind = z.union([queueKind, z.literal(UNAPPROVED_DAYS_BLOCKER)])
export type CloseBlockerKind = z.infer<typeof closeBlockerKind>

/** PD-624: one pending person-day, so the blocker says WHICH days to chase. */
export const unapprovedDaySchema = z.strictObject({
  attendance_record_id: id,
  person_name_ar: z.string().nullable(),
  job_no: z.string().nullable(),
  entry_date: dateString,
  /** `captured` (never submitted into a chain) · `in_chain` · `reopened`. */
  status: z.string().min(1),
  /** The role name of the station holding the day when it is `in_chain`; null otherwise. */
  station_name_ar: z.string().nullable(),
})
export type UnapprovedDay = z.infer<typeof unapprovedDaySchema>

/** 409 detail for propose/approve: the blocking items, each with its open queue item. */
export const blockingItemsSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      kind: closeBlockerKind,
      owner_role: z.string().min(1),
      owner_role_name_ar: z.string().min(1).nullable().optional(),
      subject: z.string().min(1).nullable().optional(),
      queue_item_id: id,
      /**
       * E2E-008: set on a HALTED SLIP's entry — the slip's own `halt_reason`. `kind` is then
       * only the queue kind the owner/SLA is resolved from, and names the cause only when
       * the reason has a queue kind of its own (e.g. `ss_pot_missing` has none).
       */
      halt_reason: payslipHaltReason.nullable().optional(),
      /** PD-624: on the `unapproved_days` entry — how many person-days are pending. */
      day_count: z.int().nonnegative().optional(),
      /** PD-624: the pending days themselves (the first 50, oldest first). */
      days: z.array(unapprovedDaySchema).optional(),
    }),
  ),
})
export type BlockingItems = z.infer<typeof blockingItemsSchema>

/** 409 detail when the approver is the proposer (§7.3 segregation). */
export const sameActorSchema = z.strictObject({
  period_id: id,
  actor_id: id,
})
export type SameActor = z.infer<typeof sameActorSchema>
