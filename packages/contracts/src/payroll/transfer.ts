import { z } from 'zod'
import { id, moneyString, periodString, reasonText } from '../common.js'
import { internalTransferListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { payslipLineType, transferKind } from './enums.js'
import { internalTransferRowSchema } from './rows.js'

/**
 * `POST /internal-transfers`, `/apply`, `/void` (spec §4, §2.15; IR-8 + BR-18).
 *
 * A transfer MOVES hours or money — it never copies. The preview returns both slips'
 * deltas and their lines, so an operator sees exactly what leaves and what arrives; the
 * source keeps its row with `payable = false` and a `transfer_out` line.
 */

/** A typed JSONB ref: `{payslip_id}` | `{department_id, period}` (0511). */
export const transferRefSchema = z.record(z.string(), z.unknown())
export type TransferRef = z.infer<typeof transferRefSchema>

/** POST body: `{kind, from_ref, to_ref, hours | amount, source_attendance_record_ids, reason}`. */
export const createInternalTransferSchema = z
  .strictObject({
    kind: transferKind,
    from_ref: transferRefSchema,
    to_ref: transferRefSchema,
    hours_seconds: z.int().positive().optional(),
    amount: moneyString.optional(),
    source_attendance_record_ids: z.array(id).default([]),
    reason: reasonText,
  })
  .superRefine((body, ctx) => {
    if (body.hours_seconds === undefined && body.amount === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a transfer moves something: supply hours_seconds or amount',
        path: ['amount'],
      })
    }
  })
export type CreateInternalTransferInput = z.infer<typeof createInternalTransferSchema>

/** One line the preview shows on either slip. */
export const transferPreviewLineSchema = z.strictObject({
  payslip_id: id.nullable(),
  line_type: payslipLineType,
  amount: moneyString,
  hours_seconds: z.int().nullable(),
})
export type TransferPreviewLine = z.infer<typeof transferPreviewLineSchema>

/** The preview response — both sides' net deltas and the lines that carry them. */
export const internalTransferPreviewResponseSchema = z.strictObject({
  source_delta: moneyString,
  target_delta: moneyString,
  source_lines: z.array(transferPreviewLineSchema),
  target_lines: z.array(transferPreviewLineSchema),
})
export type InternalTransferPreviewResponse = z.infer<typeof internalTransferPreviewResponseSchema>

export const internalTransferResponseSchema = z.strictObject({
  transfer: internalTransferRowSchema,
})
export type InternalTransferResponse = z.infer<typeof internalTransferResponseSchema>

/**
 * `GET /internal-transfers?person=&period=` — P-13's transfer LIST (PD-94). `period`
 * matches the ref's own `period` key or the source/target payslip's `period_ref`.
 */
export const internalTransfersQuerySchema = z.strictObject({
  person: id.optional(),
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type InternalTransfersQuery = z.infer<typeof internalTransfersQuerySchema>

export const internalTransfersResponseSchema = z.strictObject({
  rows: z.array(internalTransferRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: internalTransferListTotalsSchema,
})
export type InternalTransfersResponse = z.infer<typeof internalTransfersResponseSchema>

/** `POST /internal-transfers/{id}/void` — reverses both lines, so it needs a reason. */
export const voidInternalTransferSchema = z.strictObject({ reason: reasonText })
export type VoidInternalTransferInput = z.infer<typeof voidInternalTransferSchema>
