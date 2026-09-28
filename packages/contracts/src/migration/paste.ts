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

/**
 * A stable machine-readable finding (W3-10): `code` is what the UI maps to Arabic, `params`
 * carries the cell/field detail for the message. It travels NEXT TO the human `warnings`/
 * `errors` string arrays (aligned by index), so existing readers keep working while the app
 * stops depending on the server's English prose.
 */
export const openingBalancePasteFindingSchema = z.strictObject({
  code: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
})
export type OpeningBalancePasteFinding = z.infer<typeof openingBalancePasteFindingSchema>

export const openingBalancePasteDiffRowSchema = z.strictObject({
  row_number: z.int().positive(),
  person: z.record(z.string(), z.unknown()).nullable(),
  values: z.record(z.string(), z.strictObject({ value: z.unknown(), unit: z.string().min(1) })),
  warnings: z.array(z.string()),
  errors: z.array(z.string()),
  /** Aligned with `warnings` by index (W3-10); absent only on a stored row from before. */
  warning_codes: z.array(openingBalancePasteFindingSchema).optional(),
  /** Aligned with `errors` by index (W3-10). */
  error_codes: z.array(openingBalancePasteFindingSchema).optional(),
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
  /** Aligned with `errors` by index (W3-10); the UI maps these to Arabic. */
  error_codes: z.array(openingBalancePasteFindingSchema).optional(),
})
export type OpeningBalancePasteSkippedRow = z.infer<typeof openingBalancePasteSkippedRowSchema>
export const applyOpeningBalancePasteResponseSchema = z.strictObject({
  applied_plan_count: z.int().nonnegative(),
  skipped: z.array(openingBalancePasteSkippedRowSchema),
})
export type ApplyOpeningBalancePasteResponse = z.infer<typeof applyOpeningBalancePasteResponseSchema>
