import { z } from 'zod'
import { id, periodString } from '../common.js'
import { payrollPeriodListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { queueKind } from '../attendance/enums.js'
import { accountingPeriodStatus } from './enums.js'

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
})
export type PayrollPeriodRow = z.infer<typeof payrollPeriodRowSchema>

export const payrollPeriodsResponseSchema = z.strictObject({
  rows: z.array(payrollPeriodRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: payrollPeriodListTotalsSchema,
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

export const closePeriodResponseSchema = z.strictObject({
  period_id: id,
  status: accountingPeriodStatus,
})
export type ClosePeriodResponse = z.infer<typeof closePeriodResponseSchema>

/** 409 detail for propose/approve: the blocking items, each with its open queue item. */
export const blockingItemsSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      kind: queueKind,
      owner_role: z.string().min(1),
      owner_role_name_ar: z.string().min(1).nullable().optional(),
      subject: z.string().min(1).nullable().optional(),
      queue_item_id: id,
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
