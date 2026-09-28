import { z } from 'zod'
import { id, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { paymentListTotalsSchema } from '../list-totals.js'
import { validateChannelData } from './channels.js'
import { paymentChannel, paymentInstructionStatus } from './enums.js'
import {
  netPayableString,
  paymentFileRowSchema,
  paymentInstructionRowSchema,
  suspenseBalanceRowSchema,
} from './rows.js'

/**
 * The disbursement routes (spec §4, §2.16; FR-PAY-17, INV-13, INV-14, P-10):
 * `POST /payments/files`, export/transmit/recall, hold/release and the channel-data PUT.
 *
 * A held (`موقف`) instruction is excluded from every file BY THE FILE'S OWN QUERY
 * (`status = 'normal'` only, INV-13). Release requires a different actor (INV-14): the
 * 409 `SameActor` is raised when the holder tries to release.
 */

/** `POST /payments/files` body `{scope, channel}` — excludes موقف by construction. */
export const createPaymentFileSchema = z.strictObject({
  scope: z.string().min(1),
  channel: paymentChannel,
})
export type CreatePaymentFileInput = z.infer<typeof createPaymentFileSchema>

/** `→ {id, instruction_count, total}` (spec §4). */
export const createPaymentFileResponseSchema = z.strictObject({
  id,
  instruction_count: z.int().nonnegative(),
  total: netPayableString,
})
export type CreatePaymentFileResponse = z.infer<typeof createPaymentFileResponseSchema>

export const paymentFileResponseSchema = z.strictObject({ file: paymentFileRowSchema })
export type PaymentFileResponse = z.infer<typeof paymentFileResponseSchema>

/** `POST /payments/files/{id}/recall`. */
export const recallPaymentFileSchema = z.strictObject({ reason_code_id: id })
export type RecallPaymentFileInput = z.infer<typeof recallPaymentFileSchema>

/**
 * `POST /payments/files/{id}/void` (E2E-R02-011) — cancel a `generated` (untransmitted)
 * file. The reason is mandatory: voiding frees the file's instructions for edit, and the
 * audit trail must say who freed them and why. `transmitted`/`recalled`/`voided` are a 409.
 */
export const voidPaymentFileSchema = z.strictObject({ reason_code_id: id })
export type VoidPaymentFileInput = z.infer<typeof voidPaymentFileSchema>

/** `POST /payments/{id}/hold` — the reason is mandatory (a موقف names who/why). */
export const holdPaymentInstructionSchema = z.strictObject({ reason_code_id: id })
export type HoldPaymentInstructionInput = z.infer<typeof holdPaymentInstructionSchema>

/**
 * `PUT /payments/{id}/channel-data` — validated per channel by the contracts' schemas
 * (spec §1.7/§2.16). An instruction whose data fails is `incomplete`, never silently paid.
 */
export const putPaymentChannelDataSchema = z
  .strictObject({
    channel: paymentChannel,
    channel_data: z.record(z.string(), z.unknown()),
  })
  .superRefine((body, ctx) => {
    const result = validateChannelData(body.channel, body.channel_data)
    if (!result.ok) {
      ctx.addIssue({
        code: 'custom',
        message: `channel_data is incomplete for ${body.channel}: missing ${result.missing.join(', ')}`,
        path: ['channel_data'],
      })
    }
  })
export type PutPaymentChannelDataInput = z.infer<typeof putPaymentChannelDataSchema>

/** `GET /payments/held?scope=` (P-10). */
export const heldPaymentsQuerySchema = z.strictObject({
  scope: z.string().optional(),
  channel: paymentChannel.optional(),
  ...pageQuerySchema.shape,
})
export type HeldPaymentsQuery = z.infer<typeof heldPaymentsQuerySchema>

export const heldPaymentRowSchema = z.strictObject({
  instruction: paymentInstructionRowSchema,
  suspense_balance: suspenseBalanceRowSchema.nullable(),
})
export type HeldPaymentRow = z.infer<typeof heldPaymentRowSchema>

export const heldPaymentsResponseSchema = z.strictObject({
  rows: z.array(heldPaymentRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type HeldPaymentsResponse = z.infer<typeof heldPaymentsResponseSchema>

/**
 * `GET /payments?scope=&channel=&status=` — P-10's instruction LIST (PD-94). `scope`
 * narrows on the settlement's `period_ref`; `channel` and `status` are the
 * instruction's own columns. Every filter is optional.
 */
export const paymentsQuerySchema = z.strictObject({
  scope: z.string().optional(),
  channel: paymentChannel.optional(),
  status: paymentInstructionStatus.optional(),
  ...pageQuerySchema.shape,
})
export type PaymentsQuery = z.infer<typeof paymentsQuerySchema>

export const paymentsResponseSchema = z.strictObject({
  rows: z.array(paymentInstructionRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: paymentListTotalsSchema,
})
export type PaymentsResponse = z.infer<typeof paymentsResponseSchema>

/** `GET /payments/scopes` — settlement periods that have at least one instruction. */
export const paymentScopesResponseSchema = z.strictObject({
  scopes: z.array(periodString),
})
export type PaymentScopesResponse = z.infer<typeof paymentScopesResponseSchema>
