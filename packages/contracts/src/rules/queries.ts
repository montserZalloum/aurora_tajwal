import { z } from 'zod'
import { pageQuerySchema } from '../pagination.js'

export const ruleSetListQuerySchema = z.strictObject({
  kind: z.string().min(1).optional(),
  status: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type RuleSetListQuery = z.infer<typeof ruleSetListQuerySchema>

export const ruleTemplateListQuerySchema = z.strictObject({
  kind: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type RuleTemplateListQuery = z.infer<typeof ruleTemplateListQuerySchema>

export const siteProfileListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type SiteProfileListQuery = z.infer<typeof siteProfileListQuerySchema>

export const tagListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type TagListQuery = z.infer<typeof tagListQuerySchema>

export const tagMemberListQuerySchema = z.strictObject({
  as_of: z.string().min(1).optional(),
  /** Narrows to ONE subject — E-2 ends a contract's tag and needs that membership's id. */
  subject_ref: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type TagMemberListQuery = z.infer<typeof tagMemberListQuerySchema>

export const dryRunReportQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type DryRunReportQuery = z.infer<typeof dryRunReportQuerySchema>
