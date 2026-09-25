import { z } from 'zod'
import { id } from '../common.js'
import { OPENING_PLAN_KINDS } from './plan.js'

const pasteCell = z.string()
export const openingBalancePasteRequestSchema = z.strictObject({
  kind: z.enum(OPENING_PLAN_KINDS),
  mapping: z.record(z.string(), z.strictObject({ field: z.string().min(1), unit: z.string().min(1) })),
  rows: z.array(z.array(pasteCell)),
})
export type OpeningBalancePasteRequest = z.infer<typeof openingBalancePasteRequestSchema>

export const openingBalancePasteDiffRowSchema = z.strictObject({
  row_number: z.int().positive(),
  person: z.record(z.string(), z.unknown()).nullable(),
  values: z.record(z.string(), z.unknown()),
  warnings: z.array(z.string()),
  errors: z.array(z.string()),
})
export type OpeningBalancePasteDiffRow = z.infer<typeof openingBalancePasteDiffRowSchema>
export const openingBalancePasteDiffResponseSchema = z.strictObject({
  diff_id: id,
  rows: z.array(openingBalancePasteDiffRowSchema),
  computed_totals: z.record(z.string(), z.string()),
  sheet_totals_ignored: z.record(z.string(), z.string()),
})
export type OpeningBalancePasteDiffResponse = z.infer<typeof openingBalancePasteDiffResponseSchema>
export const applyOpeningBalancePasteRequestSchema = z.strictObject({})
export type ApplyOpeningBalancePasteRequest = z.infer<typeof applyOpeningBalancePasteRequestSchema>
export const applyOpeningBalancePasteResponseSchema = z.strictObject({ applied_plan_count: z.int().nonnegative() })
export type ApplyOpeningBalancePasteResponse = z.infer<typeof applyOpeningBalancePasteResponseSchema>
