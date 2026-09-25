import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { id, moneyString } from '../common.js'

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
export const explainControlTotalRequestSchema = z.strictObject({ reason_code_id: id, note: z.string().min(3).max(1000) })
export type ExplainControlTotalRequest = z.infer<typeof explainControlTotalRequestSchema>
export const explainControlTotalResponseSchema = migrationControlTotalRowSchema
export type ExplainControlTotalResponse = z.infer<typeof explainControlTotalResponseSchema>
