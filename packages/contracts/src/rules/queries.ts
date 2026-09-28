import { z } from 'zod'
import { pageQuerySchema } from '../pagination.js'

/**
 * `POST /rule-sets/{id}/activate` (owner ruling 27 Sep 2026, E2E-R02-006).
 *
 * `effective_from` is the day the activated rules take effect. Absent = today, the
 * only behaviour the product had before this ruling. A PAST date backdates the set:
 * the API accepts it only when it lands in an open accounting period of the set's
 * scope, no earlier than the earliest open period there and no earlier than the
 * predecessor's own start; a `reason` is then mandatory (the activation is already a
 * sensitive, audited action — a backdate is the case the reason exists for).
 *
 * `reason` carries no minimum here: the default path's reason law is the audit
 * writer's (`is_sensitive` ⇒ non-empty), and tightening it in the contract would turn a
 * blank default activation's `ReasonRequired` into a `ValidationFailed`.
 */
export const ruleSetActivationSchema = z.object({
  effective_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'effective_from must be yyyy-MM-dd')
    .optional(),
  reason: z.string().optional(),
})
export type RuleSetActivationInput = z.infer<typeof ruleSetActivationSchema>

export const activationPreviewQuerySchema = z.strictObject({
  effective_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'effective_from must be yyyy-MM-dd')
    .optional(),
})
export type ActivationPreviewQuery = z.infer<typeof activationPreviewQuerySchema>

/**
 * `GET /rule-sets/{id}/activation-preview` — the read A-9's dialog makes before the
 * clerk confirms a backdated activation: which open months would be recomputed, and
 * whether the chosen date is even allowed.
 */
export type ActivationPreview = {
  effectiveFrom: string
  /** A past date: the case that needs a reason and recomputes already-open months. */
  isPast: boolean
  reasonRequired: boolean
  allowed: boolean
  /** The machine condition a refusal would carry, null when `allowed`. */
  refusalCondition: string | null
  /** `yyyy-MM` of the earliest open/reopened accounting period in scope, null when none exists. */
  earliestOpenMonth: string | null
  /** Open `yyyy-MM` months with attendance records from `effectiveFrom` through today. */
  recomputeMonths: string[]
}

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

/**
 * `POST /site-profiles/{id}/clone` (spec §4, guardrail 4). The browser names the draft
 * and (optionally) notes why it differs from the source; every other field — the code,
 * the rule-set id, the provenance — is the server's, because a browser-minted id is one
 * that does not exist after a refresh.
 *
 * `name_ar` is required: a catalogue of unnamed drafts is exactly the "forty empty
 * fields" guardrail 4 exists to replace. `description` is the optional note the A-11
 * clone form carries, so it is nullable and may be omitted.
 */
export const siteProfileCloneSchema = z.object({
  name_ar: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
})
export type SiteProfileCloneInput = z.infer<typeof siteProfileCloneSchema>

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
