import { z } from 'zod'
import { dateString, id, moneyString, periodString } from '../common.js'
import { advanceListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { instantString } from '../attendance/enums.js'
import { advanceChannel, advanceRecoveryStage } from './enums.js'
import { advanceInstallmentRowSchema, advanceRecoveryRowSchema, advanceRowSchema } from './rows.js'

/**
 * The advance flow (spec §4, §2.12; FR-PAY-10, BR-12, INV-17, case H2):
 * window → request → review → approve → voucher → disburse → installments; then
 * reconciliation, recovery stages and write-off.
 *
 * INV-17 lives in `voucherAdvanceSchema`: a voucher requires a non-empty `voucher_no`
 * (the person key is `person_id`, NOT NULL on the table).
 */

/** `POST /advance-windows`. */
export const createAdvanceWindowSchema = z
  .strictObject({
    scope_ref: z.string().min(1),
    opens_at: instantString,
    closes_at: instantString,
  })
  .superRefine((body, ctx) => {
    if (body.closes_at <= body.opens_at) {
      ctx.addIssue({ code: 'custom', message: 'closes_at must be after opens_at', path: ['closes_at'] })
    }
  })
export type CreateAdvanceWindowInput = z.infer<typeof createAdvanceWindowSchema>

/** How a schedule plan was chosen (E2E-R02-007): by a count, or by a fixed instalment. */
export const advanceInstalmentMode = z.enum(['count', 'amount'])
export type AdvanceInstalmentMode = z.infer<typeof advanceInstalmentMode>

/**
 * `POST /advances`.
 *
 * PD-6 / gap E2E-R02-007: the request captures the SCHEDULE PLAN the clerk intends —
 * the issue date, the first deduction month and EITHER a number of instalments OR a
 * fixed per-instalment amount — so the schedule is visible before the advance is even
 * approved. `instalment_mode` names which was chosen; the store keeps the count for
 * `count` and the amount for `amount`. The plan is OPTIONAL and stored on the `advance`
 * row; the instalment ROWS are still created at DISBURSEMENT (`advance.service.ts`),
 * which is the point the model's workflow expects them.
 *
 * `.nullish()` (not `.default(null)`) so an existing direct caller — the employee
 * portal, `cases/h/h2` — keeps compiling and a pre-plan request stays legal.
 */
export const createAdvanceSchema = z.strictObject({
  person_id: id,
  requested_amount: moneyString,
  pay_cycle_id: id.nullable().default(null),
  request_window_id: id.nullable().default(null),
  statement_ref: z.string().nullable().default(null),
  /** The day the advance is issued/paid. Pre-fills `disbursed_at` at disbursement. */
  issue_date: dateString.nullish(),
  /** The first month the instalments are deducted, `yyyy-MM`. */
  first_due_period: periodString.nullish(),
  /** Which scheduling choice the clerk made. */
  instalment_mode: advanceInstalmentMode.nullish(),
  /** `count` mode: how many monthly instalments. */
  instalment_count: z.int().positive().nullish(),
  /** `amount` mode: the fixed per-instalment amount (the last instalment is the remainder). */
  instalment_amount: moneyString.nullish(),
})
export type CreateAdvanceInput = z.infer<typeof createAdvanceSchema>

/**
 * `POST /advances/{id}/reschedule` — move the UNPAID instalments to future open months
 * (`E2E-R02-007`). For a `count` plan, `instalment_count` is optional: omit it to
 * re-spread the outstanding balance over the same number of instalments, or pass a new
 * count to merge/split them. A `amount` plan re-spreads at its SAME fixed amount (the
 * field here is ignored). A reason (`reason_code_id` OR a non-blank `note`) is mandatory
 * and the change is audited; instalments already posted, and any unpaid month that is
 * closed or proposed, are immutable (the service refuses with a 409).
 */
export const rescheduleAdvanceSchema = z
  .strictObject({
    first_due_period: periodString,
    instalment_count: z.int().positive().nullish(),
    reason_code_id: id.nullable().default(null),
    note: z.string().max(1000).nullable().default(null),
  })
  .superRefine((body, ctx) => {
    const hasReason = body.reason_code_id !== null || (body.note ?? '').trim() !== ''
    if (!hasReason) {
      ctx.addIssue({
        code: 'custom',
        message: 'a reschedule needs a reason_code_id or a note (BR-16)',
        path: ['note'],
      })
    }
  })
export type RescheduleAdvanceInput = z.infer<typeof rescheduleAdvanceSchema>

/** `POST /advances/{id}/review` — the amount may be adjusted (50→40 observed, §2.12). */
export const reviewAdvanceSchema = z.strictObject({
  approved_amount: moneyString.nullable().default(null),
  note: z.string().max(1000).nullable().default(null),
})
export type ReviewAdvanceInput = z.infer<typeof reviewAdvanceSchema>

/** `POST /advances/{id}/approve`. */
export const approveAdvanceSchema = z.strictObject({
  note: z.string().max(1000).nullable().default(null),
})
export type ApproveAdvanceInput = z.infer<typeof approveAdvanceSchema>

/** `POST /advances/{id}/voucher` — INV-17: a non-empty voucher number. */
export const voucherAdvanceSchema = z.strictObject({
  voucher_no: z.string().min(1),
  statement_ref: z.string().nullable().default(null),
})
export type VoucherAdvanceInput = z.infer<typeof voucherAdvanceSchema>

/** `POST /advances/{id}/disburse`. */
export const disburseAdvanceSchema = z.strictObject({
  channel: advanceChannel,
  disbursed_at: instantString.optional(),
})
export type DisburseAdvanceInput = z.infer<typeof disburseAdvanceSchema>

/** Installments: `=1000/3` (spec §2.12); BR-12 counts only POSTED ones against the balance. */
export const advanceInstallmentSchema = z.strictObject({
  sequence: z.int().positive(),
  due_period: periodString,
  amount: moneyString,
})
export type AdvanceInstallmentInput = z.infer<typeof advanceInstallmentSchema>

export const advanceResponseSchema = z.strictObject({ advance: advanceRowSchema })
export type AdvanceResponse = z.infer<typeof advanceResponseSchema>

/**
 * `GET /advances?cycle=&person=` — P-6's advance LIST (PD-94). Both filters are
 * optional; the response is the one list envelope (`rows` + `total_row_count`).
 */
export const advanceListQuerySchema = z.strictObject({
  cycle: id.optional(),
  person: id.optional(),
  ...pageQuerySchema.shape,
})
export type AdvanceListQuery = z.infer<typeof advanceListQuerySchema>

export const advanceListResponseSchema = z.strictObject({
  rows: z.array(advanceRowSchema.extend({
    /** Total amount already recovered through posted payslip lines or opening-balance posting. */
    recovered_amount: moneyString,
    /** Remaining balance under the existing recovery status rules. */
    outstanding_amount: moneyString,
  })),
  total_row_count: z.int().nonnegative(),
  totals: advanceListTotalsSchema,
})
export type AdvanceListResponse = z.infer<typeof advanceListResponseSchema>
export type AdvanceListRow = AdvanceListResponse['rows'][number]

export const advanceInstallmentsResponseSchema = z.strictObject({
  advance_id: id,
  rows: z.array(advanceInstallmentRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type AdvanceInstallmentsResponse = z.infer<typeof advanceInstallmentsResponseSchema>

/** `GET /advances/{id}/installments` (spec §4). */
export const advanceInstallmentsQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type AdvanceInstallmentsQuery = z.infer<typeof advanceInstallmentsQuerySchema>

/** One unmatched reimbursement row in the reconciliation (H3 — never a bare constant). */
export const advanceReconciliationRowSchema = z.strictObject({
  person_id: id,
  voucher_no: z.string().nullable(),
  vouchered: moneyString,
  withheld: moneyString,
  gap: moneyString,
})
export type AdvanceReconciliationRow = z.infer<typeof advanceReconciliationRowSchema>

/** `GET /advances/reconciliation?cycle=` — Σ vouchers vs Σ withheld, with its rows. */
export const advanceReconciliationResponseSchema = z.strictObject({
  pay_cycle_id: id.nullable(),
  vouchered_total: moneyString,
  withheld_total: moneyString,
  gap: moneyString,
  unmatched_rows: z.array(advanceReconciliationRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type AdvanceReconciliationResponse = z.infer<typeof advanceReconciliationResponseSchema>

/** `POST /advances/{id}/recovery` — opens the recovery (case H2). */
export const openAdvanceRecoverySchema = z.strictObject({
  last_known_contact: z.string().nullable().default(null),
  note: z.string().max(1000).nullable().default(null),
})
export type OpenAdvanceRecoveryInput = z.infer<typeof openAdvanceRecoverySchema>

/** `POST /advances/{id}/recovery/stage`. */
export const advanceRecoveryStageSchema = z.strictObject({
  stage: advanceRecoveryStage,
  note: z.string().max(1000).nullable().default(null),
  next_action_due: dateString.nullable().default(null),
})
export type AdvanceRecoveryStageInput = z.infer<typeof advanceRecoveryStageSchema>

/** `POST /advances/{id}/recovery/write-off` — reason code + a SECOND approver (§7.3). */
export const advanceWriteOffSchema = z.strictObject({
  reason_code_id: id,
  second_approver_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type AdvanceWriteOffInput = z.infer<typeof advanceWriteOffSchema>

export const advanceRecoveryResponseSchema = z.strictObject({
  recovery: advanceRecoveryRowSchema,
})
export type AdvanceRecoveryResponse = z.infer<typeof advanceRecoveryResponseSchema>

/* ─────────────────────────── the instalment plan (E2E-R02-007) ───────────────────────────
 *
 * The schedule the P-6 modal shows BEFORE submit and the API materialises at
 * disbursement. The arithmetic is EXACT and uses no float: money is NUMERIC(18,4), so an
 * amount is a whole number of 0.0001 units (`BigInt`), the per-instalment base is an
 * integer division and the LAST instalment absorbs the remainder — `=1000/3` is
 * `333.3333 + 333.3333 + 333.3334`, summing exactly to the amount (INV-6's 4-dp scale).
 * It lives in the contracts so the page and the service compute the SAME schedule.
 */

/** One planned instalment: the month it is due and its exact 4-dp amount. */
export type AdvanceScheduleRow = {
  sequence: number
  due_period: string
  amount: string
}

const MINOR_UNITS_PER_JOD = 10000n

/** An exact 4-dp money string → whole 0.0001 units. Rejects a float-shaped or negative value. */
function minorUnitsOf(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(value)
  if (!match) {
    throw new RangeError(`advance schedule: ${JSON.stringify(value)} is not a non-negative decimal string`)
  }
  const whole = match[1] ?? '0'
  const frac = (match[2] ?? '').padEnd(4, '0')
  return BigInt(whole) * MINOR_UNITS_PER_JOD + BigInt(frac)
}

/** Whole 0.0001 units → the exact 4-dp money string. */
function minorUnitsToMoney(units: bigint): string {
  const whole = units / MINOR_UNITS_PER_JOD
  const frac = (units % MINOR_UNITS_PER_JOD).toString().padStart(4, '0')
  return `${whole}.${frac}`
}

/** `yyyy-MM` shifted by whole months, month 1 = January. */
export function shiftPeriodMonths(period: string, months: number): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period)
  if (!match) throw new RangeError(`shiftPeriodMonths: ${JSON.stringify(period)} is not yyyy-MM`)
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + months
  const year = Math.floor(total / 12)
  const month = (total % 12 + 12) % 12 + 1
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
}

/**
 * Build a monthly schedule from `first_due_period`. Exactly ONE of `instalment_count`
 * (split EQUALLY) and `instalment_amount` (every instalment the fixed amount) is given.
 *
 *   count  — `=1000/3` ⇒ `333.3333 + 333.3333 + 333.3334` (last absorbs the remainder).
 *   amount — 100 at 30/month ⇒ `30 + 30 + 30 + 10`; 90 at 30 ⇒ `30 + 30 + 30`;
 *            100 at 150 ⇒ `100` (the fixed amount is capped by what is left).
 *
 * The rows sum EXACTLY to `amount` (INV-6's 4-dp scale); a 0.0001-unit instalment is the
 * floor, so a fixed amount finer than the remainder cannot produce a zero row.
 */
export function buildAdvanceSchedule(input: {
  amount: string
  first_due_period: string
  instalment_count?: number | null
  instalment_amount?: string | null
}): AdvanceScheduleRow[] {
  const hasCount = input.instalment_count !== undefined && input.instalment_count !== null
  const hasAmount = input.instalment_amount !== undefined && input.instalment_amount !== null
  if (hasCount === hasAmount) {
    throw new RangeError(
      'buildAdvanceSchedule: give exactly one of instalment_count and instalment_amount',
    )
  }
  const units = minorUnitsOf(input.amount)
  if (units <= 0n) throw new RangeError('buildAdvanceSchedule: amount must be greater than zero')
  const rows: AdvanceScheduleRow[] = []

  if (hasCount) {
    if (!Number.isInteger(input.instalment_count) || (input.instalment_count as number) < 1) {
      throw new RangeError('buildAdvanceSchedule: instalment_count must be a positive integer')
    }
    const count = BigInt(input.instalment_count as number)
    if (units < count) {
      throw new RangeError(
        'buildAdvanceSchedule: amount too small for that many instalments (each must reach 0.0001)',
      )
    }
    const base = units / count
    const remainder = units % count
    for (let index = 0; index < (input.instalment_count as number); index += 1) {
      const isLast = index === (input.instalment_count as number) - 1
      rows.push({
        sequence: index + 1,
        due_period: shiftPeriodMonths(input.first_due_period, index),
        amount: minorUnitsToMoney(isLast ? base + remainder : base),
      })
    }
    return rows
  }

  const per = minorUnitsOf(input.instalment_amount as string)
  if (per <= 0n) throw new RangeError('buildAdvanceSchedule: instalment_amount must be positive')
  let remaining = units
  let index = 0
  while (remaining > 0n) {
    const part = remaining >= per ? per : remaining
    rows.push({
      sequence: index + 1,
      due_period: shiftPeriodMonths(input.first_due_period, index),
      amount: minorUnitsToMoney(part),
    })
    remaining -= part
    index += 1
  }
  return rows
}

/**
 * The number of instalments a fixed per-instalment amount buys: `ceil(amount ÷ fixed)`.
 * The P-6 modal shows this beside «قيمة القسط» so the clerk sees the count before submit.
 */
export function countForFixedInstalment(amount: string, fixed: string): number {
  const units = minorUnitsOf(amount)
  const per = minorUnitsOf(fixed)
  if (per <= 0n) throw new RangeError('countForFixedInstalment: the fixed amount must be positive')
  if (units <= 0n) throw new RangeError('countForFixedInstalment: the amount must be positive')
  return Number((units + per - 1n) / per)
}
