import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { dateString, id } from '../common.js'
import { migrationControlTotalRowSchema } from './control-total.js'
import { openingBalancePlanRowSchema } from './plan.js'

export const OPENING_BATCH_STATUSES = ['open','entering','reconciling','reconciled','posted','void'] as const
export const openingBalanceBatchRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  as_of_date: dateString,
  label_ar: z.string().min(1),
  status: z.enum(OPENING_BATCH_STATUSES),
  opened_by: id,
  opened_at: instantString,
  closed_by: id.nullable(),
  closed_at: instantString.nullable(),
  /** The users' display names, resolved by the read (never a raw ULID on screen). */
  opened_by_display_name: z.string().nullable().optional(),
  closed_by_display_name: z.string().nullable().optional(),
  customer_control_sheet_key: z.string().nullable(),
  control_source: z.enum(['customer','internal']),
  notes: z.string().nullable(),
})
export type OpeningBalanceBatchRow = z.infer<typeof openingBalanceBatchRowSchema>

export const createOpeningBalanceBatchRequestSchema = z.strictObject({
  as_of_date: dateString,
  label_ar: z.string().min(1).max(200),
  control_source: z.enum(['customer','internal']),
  customer_control_sheet_key: z.string().min(1).optional(),
  notes: z.string().max(1000).nullable().optional(),
})
export type CreateOpeningBalanceBatchRequest = z.infer<typeof createOpeningBalanceBatchRequestSchema>
export const closeOpeningBalanceBatchRequestSchema = z.strictObject({ reason: z.string().max(1000).nullable().optional() })
export type CloseOpeningBalanceBatchRequest = z.infer<typeof closeOpeningBalanceBatchRequestSchema>
export const voidOpeningBalanceBatchRequestSchema = z.strictObject({ reason_code_id: id, note: z.string().min(3).max(1000) })
export type VoidOpeningBalanceBatchRequest = z.infer<typeof voidOpeningBalanceBatchRequestSchema>
export const postOpeningBalanceBatchResponseSchema = z.strictObject({ batch_id: id, posted_plan_count: z.int().nonnegative() })
export type PostOpeningBalanceBatchResponse = z.infer<typeof postOpeningBalanceBatchResponseSchema>
export const openingBalanceBatchesResponseSchema = z.strictObject({ rows: z.array(openingBalanceBatchRowSchema), total_row_count: z.int().nonnegative() })
export type OpeningBalanceBatchesResponse = z.infer<typeof openingBalanceBatchesResponseSchema>
/** `GET /opening-balances/batches/{id}`. */
export const openingBalanceBatchDetailResponseSchema = z.strictObject({
  batch: openingBalanceBatchRowSchema,
  plans: z.array(openingBalancePlanRowSchema),
  control_totals: z.array(migrationControlTotalRowSchema),
})
export type OpeningBalanceBatchDetailResponse = z.infer<typeof openingBalanceBatchDetailResponseSchema>
