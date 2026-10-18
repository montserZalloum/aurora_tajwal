import { z } from 'zod'
import { dateString, id, moneyString, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { payslipHaltReason, payrollRunStatus, payrollVersionKind } from './enums.js'
import { negativeNetDecisionStaleNoticeSchema, payrollRunRowSchema, payslipRowSchema } from './rows.js'

/**
 * `POST /payroll/runs`, `GET /payroll/runs` and the SSE progress event (spec §4).
 *
 * A run is started for a monthly period OR a free-date cycle — exactly one. 409 if the
 * period is closed (spec §2.1); progress arrives on `/events` (spec §4), and the run's
 * counts are stated server-side with their row counts (INV-9).
 */

/** `POST /payroll/runs`: `{accounting_period_id | pay_cycle_id, version_kind}` (spec §4). */
/**
 * PD-400: a month is named by its `accounting_period_id` OR by `{department_id, year_month}`
 * — the first run of a department-month CREATES its `accounting_period` row (`open`), so
 * P-1's «a month with no row is open» and P-2's start agree; a cycle is named by its id.
 */
export const startPayrollRunSchema = z
  .strictObject({
    accounting_period_id: id.optional(),
    department_id: id.optional(),
    year_month: periodString.optional(),
    pay_cycle_id: id.optional(),
    version_kind: payrollVersionKind,
    classification_override: z
      .strictObject({
        reason_code_id: id.optional(),
        note: z.string().trim().min(1).max(1000).optional(),
      })
      .superRefine((override, ctx) => {
        if (!override.reason_code_id && !override.note) {
          ctx.addIssue({
            code: 'custom',
            message: 'classification_override requires a reason_code_id or note',
          })
        }
      })
      .optional(),
  })
  .superRefine((body, ctx) => {
    const byMonth = body.department_id !== undefined || body.year_month !== undefined
    if (byMonth && (body.department_id === undefined || body.year_month === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'department_id and year_month name a month together' })
    }
    const named = [body.accounting_period_id !== undefined, byMonth, body.pay_cycle_id !== undefined].filter(Boolean).length
    if (named !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'exactly one of accounting_period_id (a month), department_id + year_month (a month), or pay_cycle_id (a cycle)',
      })
    }
  })
export type StartPayrollRunInput = z.infer<typeof startPayrollRunSchema>

/** `→ {run_id, job_id}`; progress is watched on `/events` (spec §4). */
export const startPayrollRunResponseSchema = z.strictObject({
  run_id: id,
  job_id: z.string().nullable(),
})
export type StartPayrollRunResponse = z.infer<typeof startPayrollRunResponseSchema>

/** One halted subject: the person, the reason and the queue item it raised (spec §1.1). */
export const payrollRunHaltSchema = z.strictObject({
  person_id: id,
  employment_contract_id: id.optional(),
  reason: payslipHaltReason,
  queue_item_id: id.nullable(),
  /** All measured day conflicts behind one person-window halt; queue_item_id stays the primary link. */
  conflict_item_ids: z.array(id).optional(),
  /** G-93 dates covered by a measured paid-leave/attendance conflict. */
  conflict_dates: z.array(dateString).optional(),
  /** Configured leave names from the measured conflict evidence. */
  conflict_leave_type_names_ar: z.array(z.string()).optional(),
  summed_net: moneyString.optional(),
  payslip_id: id.optional(),
  person_name_ar: z.string().nullable().optional(),
  master_job_number: z.string().nullable().optional(),
})
export type PayrollRunHalt = z.infer<typeof payrollRunHaltSchema>

export const payrollRunNoticeSchema = negativeNetDecisionStaleNoticeSchema.extend({
  person_id: id,
  reason: z.literal('negative_net_decision_stale'),
  person_name_ar: z.string().nullable().optional(),
})
export type PayrollRunNotice = z.infer<typeof payrollRunNoticeSchema>

/** The run's own counts, computed server-side over the full set (INV-9). */
export const payrollRunCountsSchema = z.strictObject({
  contracts: z.int().nonnegative(),
  slips: z.int().nonnegative(),
  lines: z.int().nonnegative(),
  halted: z.int().nonnegative(),
})
export type PayrollRunCounts = z.infer<typeof payrollRunCountsSchema>

/** `GET /payroll/runs/{id}` — status, halts by reason, counts and the two snapshot ids. */
export const payrollRunResponseSchema = z.strictObject({
  run: payrollRunRowSchema,
  halts: z.array(payrollRunHaltSchema),
  notices: z.array(payrollRunNoticeSchema).optional(),
  counts: payrollRunCountsSchema,
  rule_snapshot_id: id,
  rule_set_version: z.int(),
  input_snapshot_id: id.nullable(),
})
export type PayrollRunResponse = z.infer<typeof payrollRunResponseSchema>

/** `GET /payroll/runs?period=&cycle=` (spec §4). */
export const payrollRunsQuerySchema = z.strictObject({
  period: periodString.optional(),
  cycle: id.optional(),
  ...pageQuerySchema.shape,
})
export type PayrollRunsQuery = z.infer<typeof payrollRunsQuerySchema>

export const payrollRunsResponseSchema = z.strictObject({
  rows: z.array(payrollRunRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type PayrollRunsResponse = z.infer<typeof payrollRunsResponseSchema>

/** `GET /payroll/runs/{id}/payslips?halted=` (spec §4). */
export const payrollRunPayslipsQuerySchema = z.strictObject({
  halted: z
    .preprocess(
      (value) =>
        value === undefined ? undefined : value === 'true' || value === '1',
      z.boolean().default(false),
    ),
  ...pageQuerySchema.shape,
})
export type PayrollRunPayslipsQuery = z.infer<typeof payrollRunPayslipsQuerySchema>

export const payrollRunPayslipsResponseSchema = z.strictObject({
  rows: z.array(payslipRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({
    gross: moneyString,
    deductions: moneyString,
    net: moneyString,
  }),
})
export type PayrollRunPayslipsResponse = z.infer<typeof payrollRunPayslipsResponseSchema>

/** `POST /payroll/runs/{id}/freeze` — lock the final payment version before settlement. */
export const freezePayrollRunSchema = z.strictObject({
  reason: z.string().trim().min(3).max(1000),
})
export type FreezePayrollRunInput = z.infer<typeof freezePayrollRunSchema>

export const freezePayrollRunResponseSchema = z.strictObject({
  run_id: id,
  frozen: z.literal(true),
  status: payrollRunStatus,
})
export type FreezePayrollRunResponse = z.infer<typeof freezePayrollRunResponseSchema>

/** The SSE progress event (spec §4, `/events`). */
export const payrollRunProgressEventSchema = z.strictObject({
  run_id: id,
  done: z.int().nonnegative(),
  total: z.int().nonnegative(),
  status: payrollRunStatus,
})
export type PayrollRunProgressEvent = z.infer<typeof payrollRunProgressEventSchema>
