import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { id } from '../common.js'

export const SEMANTIC_DATA_TYPES = ['text','enum','bool','date','instant','int','hours','money','decimal','ratio'] as const
export const SEMANTIC_SCOPE_KINDS = ['legal_entity','client','site','department','work_package'] as const

export const semanticFieldRowSchema = z.strictObject({
  id,
  root: z.string().min(1),
  key: z.string().regex(/^[a-z_][a-z0-9_]*$/),
  label_ar: z.string().min(1),
  label_en: z.string().min(1),
  data_type: z.enum(SEMANTIC_DATA_TYPES),
  measure: z.boolean(),
  summable: z.boolean(),
  source_expr: z.string().regex(/^[a-z_][a-z0-9_]*$/),
  visibility_entity: z.string().nullable(),
  visibility_field: z.string().nullable(),
  scope_kind: z.enum(SEMANTIC_SCOPE_KINDS).nullable(),
  enum_source: z.string().nullable(),
  sort_order: z.int(),
  deprecated_at: instantString.nullable(),
})
export type SemanticFieldRow = z.infer<typeof semanticFieldRowSchema>

/** `/semantic-fields` adds the CALLER's effective visibility. A hidden field is
 *  absent from the response entirely; a masked one is present and marked so the
 *  designer can refuse it in filters/group/sort/totals (R-10/W3-4). */
export const semanticFieldVisibilitySchema = z.enum(['visible', 'masked'])

export const semanticFieldResponseRowSchema = semanticFieldRowSchema.extend({
  visibility: semanticFieldVisibilitySchema,
})
export type SemanticFieldResponseRow = z.infer<typeof semanticFieldResponseRowSchema>

export const semanticFieldsResponseSchema = z.strictObject({
  rows: z.array(semanticFieldResponseRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type SemanticFieldsResponse = z.infer<typeof semanticFieldsResponseSchema>
