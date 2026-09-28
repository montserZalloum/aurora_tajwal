import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { id, moneyString } from '../common.js'
import { OPENING_PLAN_KINDS } from './plan.js'

export const CONTROL_TOTAL_UNITS = ['money','days','count'] as const
export const CONTROL_TOTAL_STATUSES = ['pending','match','mismatch','explained'] as const
export const migrationControlTotalRowSchema = z.strictObject({
  id,
  batch_id: id,
  legal_entity_id: id,
  key: z.string().min(1),
  label_ar: z.string().min(1),
  unit: z.enum(CONTROL_TOTAL_UNITS),
  control_value: moneyString,
  supplied_by: z.string().min(1),
  supplied_at: instantString,
  source_document_key: z.string().nullable(),
  system_value: moneyString.nullable(),
  live_value: moneyString.nullable(),
  difference: moneyString.nullable(),
  computed_at: instantString.nullable(),
  status: z.enum(CONTROL_TOTAL_STATUSES),
  explained_by: id.nullable(),
  explanation_reason_code_id: id.nullable(),
  explanation_note: z.string().nullable(),
  explained_at: instantString.nullable(),
})
export type MigrationControlTotalRow = z.infer<typeof migrationControlTotalRowSchema>

export const supplyControlTotalsRequestSchema = z.array(z.strictObject({
  key: z.string().min(1),
  label_ar: z.string().min(1),
  unit: z.enum(CONTROL_TOTAL_UNITS),
  control_value: moneyString,
  supplied_by: z.string().min(1),
  source_document_key: z.string().min(1).optional(),
})).min(1)
export type SupplyControlTotalsRequest = z.infer<typeof supplyControlTotalsRequestSchema>

/**
 * One key the batch MUST reconcile on, with the SERVER's own unit and Arabic label (W3-13).
 * The client cannot derive the `leave_liability_days:<leave_type_code>` keys (they depend on
 * the leave types the batch's plans use), so the reconciliation read carries them ready to
 * render — the supply form never invents a key, a unit or a label.
 */
export const openingBalanceRequiredControlKeySchema = z.strictObject({
  key: z.string().min(1),
  label_ar: z.string().min(1),
  unit: z.enum(CONTROL_TOTAL_UNITS),
})
export type OpeningBalanceRequiredControlKey = z.infer<typeof openingBalanceRequiredControlKeySchema>

/**
 * `GET /opening-balances/batches/{id}/reconciliation` — the server's own reconciliation facts
 * (W3-13): the stored control rows, the keys the batch must reconcile on, and the counts the
 * post-confirm and the KPI cards state. No count on E-9 is derived in the browser.
 */
export const openingBalanceReconciliationResponseSchema = z.strictObject({
  control_totals: z.array(migrationControlTotalRowSchema),
  required_keys: z.array(openingBalanceRequiredControlKeySchema),
  /** Non-void plans per kind — the post-confirm per-kind counts (R-9, A-6). */
  kind_counts: z.record(z.enum(OPENING_PLAN_KINDS), z.int().nonnegative()),
  /** The total non-void plan count ("خطط الدفعة") — never summed in the browser. */
  plan_count: z.int().nonnegative(),
  mismatch_count: z.int().nonnegative(),
  pending_verification_count: z.int().nonnegative(),
})
export type OpeningBalanceReconciliationResponse = z.infer<typeof openingBalanceReconciliationResponseSchema>
export const explainControlTotalRequestSchema = z.strictObject({ reason_code_id: id, note: z.string().min(3).max(1000) })
export type ExplainControlTotalRequest = z.infer<typeof explainControlTotalRequestSchema>
export const explainControlTotalResponseSchema = migrationControlTotalRowSchema
export type ExplainControlTotalResponse = z.infer<typeof explainControlTotalResponseSchema>
