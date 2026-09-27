import { z } from 'zod'
import { id } from '../common.js'
import { OPENING_PLAN_KINDS } from './plan.js'

const pasteCell = z.string()
export const openingBalancePasteMappingSchema = z.record(z.string(), z.strictObject({
  field: z.string().min(1),
  unit: z.string().min(1),
}))
export type OpeningBalancePasteMapping = z.infer<typeof openingBalancePasteMappingSchema>

export const openingBalancePasteRequestSchema = z.strictObject({
  kind: z.enum(OPENING_PLAN_KINDS),
  mapping: openingBalancePasteMappingSchema,
  rows: z.array(z.array(pasteCell)),
})
export type OpeningBalancePasteRequest = z.infer<typeof openingBalancePasteRequestSchema>

export const openingBalancePasteDiffRowSchema = z.strictObject({
  row_number: z.int().positive(),
  person: z.record(z.string(), z.unknown()).nullable(),
  values: z.record(z.string(), z.strictObject({ value: z.unknown(), unit: z.string().min(1) })),
  warnings: z.array(z.string()),
  errors: z.array(z.string()),
})
export type OpeningBalancePasteDiffRow = z.infer<typeof openingBalancePasteDiffRowSchema>

export const openingBalancePasteTotalValueSchema = z.strictObject({ value: z.string(), unit: z.string().min(1) })
export type OpeningBalancePasteTotalValue = z.infer<typeof openingBalancePasteTotalValueSchema>

export const openingBalancePasteIgnoredTotalSchema = z.strictObject({
  row_number: z.int().positive(),
  label_columns: z.array(z.string()),
  raw_text: z.string(),
  totals: z.record(z.string(), openingBalancePasteTotalValueSchema),
  errors: z.array(z.strictObject({ column: z.string(), field: z.string(), message: z.string() })),
})
export type OpeningBalancePasteIgnoredTotal = z.infer<typeof openingBalancePasteIgnoredTotalSchema>

export const openingBalancePasteDiffResponseSchema = z.strictObject({
  diff_id: id,
  mapping: openingBalancePasteMappingSchema,
  rows: z.array(openingBalancePasteDiffRowSchema),
  computed_totals: z.record(z.string(), openingBalancePasteTotalValueSchema),
  unattributed_totals: z.record(z.string(), openingBalancePasteTotalValueSchema),
  sheet_totals_ignored: z.array(openingBalancePasteIgnoredTotalSchema),
})
export type OpeningBalancePasteDiffResponse = z.infer<typeof openingBalancePasteDiffResponseSchema>
export const applyOpeningBalancePasteRequestSchema = z.strictObject({})
export type ApplyOpeningBalancePasteRequest = z.infer<typeof applyOpeningBalancePasteRequestSchema>
export const openingBalancePasteSkippedRowSchema = z.strictObject({
  row_number: z.int().positive(),
  job_number: z.string().nullable(),
  errors: z.array(z.string()).min(1),
})
export type OpeningBalancePasteSkippedRow = z.infer<typeof openingBalancePasteSkippedRowSchema>
export const applyOpeningBalancePasteResponseSchema = z.strictObject({
  applied_plan_count: z.int().nonnegative(),
  skipped: z.array(openingBalancePasteSkippedRowSchema),
})
export type ApplyOpeningBalancePasteResponse = z.infer<typeof applyOpeningBalancePasteResponseSchema>
