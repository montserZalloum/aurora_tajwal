import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { id } from '../common.js'
import { reportDefinitionSchema } from './definition.js'

export const REPORT_TEMPLATE_KINDS = ['fixed','authored'] as const
export const REPORT_TEMPLATE_STATUSES = ['draft','published','retired'] as const
export const REPORT_TEMPLATE_REVIEW_STATES = ['reviewed','unreviewed','awaiting_customer_layout'] as const

export const reportTemplateRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  key: z.string().min(1),
  name_ar: z.string().min(1),
  kind: z.enum(REPORT_TEMPLATE_KINDS),
  root: z.string().min(1),
  definition: reportDefinitionSchema,
  layout: z.record(z.string(), z.unknown()).nullable(),
  version: z.int().positive(),
  status: z.enum(REPORT_TEMPLATE_STATUSES),
  owner_id: id,
  created_at: instantString,
  published_at: instantString.nullable(),
  superseded_by: id.nullable(),
  review_state: z.enum(REPORT_TEMPLATE_REVIEW_STATES),
})
export type ReportTemplateRow = z.infer<typeof reportTemplateRowSchema>

/** `GET /report-templates` — the CONVENTIONS §4 list envelope (W3-1). */
export const reportTemplatesResponseSchema = z.strictObject({
  rows: z.array(reportTemplateRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type ReportTemplatesResponse = z.infer<typeof reportTemplatesResponseSchema>

export const createReportTemplateRequestSchema = z.strictObject({
  name_ar: z.string().min(1).max(200),
  root: z.string().min(1),
  definition: reportDefinitionSchema,
  layout: z.record(z.string(), z.unknown()).optional(),
})
export type CreateReportTemplateRequest = z.infer<typeof createReportTemplateRequestSchema>
export const updateReportTemplateRequestSchema = createReportTemplateRequestSchema
export type UpdateReportTemplateRequest = z.infer<typeof updateReportTemplateRequestSchema>
export const publishReportTemplateRequestSchema = z.strictObject({})
export type PublishReportTemplateRequest = z.infer<typeof publishReportTemplateRequestSchema>
export const forkReportTemplateRequestSchema = z.strictObject({ name_ar: z.string().min(1).max(200).optional() })
export type ForkReportTemplateRequest = z.infer<typeof forkReportTemplateRequestSchema>
export const retireReportTemplateRequestSchema = z.strictObject({ reason: z.string().min(3).max(1000) })
export type RetireReportTemplateRequest = z.infer<typeof retireReportTemplateRequestSchema>
