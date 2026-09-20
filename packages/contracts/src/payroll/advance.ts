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

/** `POST /advances`. */
export const createAdvanceSchema = z.strictObject({
  person_id: id,
  requested_amount: moneyString,
  pay_cycle_id: id.nullable().default(null),
  request_window_id: id.nullable().default(null),
  statement_ref: z.string().nullable().default(null),
})
export type CreateAdvanceInput = z.infer<typeof createAdvanceSchema>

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
  rows: z.array(advanceRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: advanceListTotalsSchema,
})
export type AdvanceListResponse = z.infer<typeof advanceListResponseSchema>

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
