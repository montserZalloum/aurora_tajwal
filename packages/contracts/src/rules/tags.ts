import { z } from 'zod'
import { nameAr, reasonText } from '../common.js'

/**
 * The A-16 tag catalogue and its dated membership (spec §4, third meeting §5.4).
 *
 * Written in P1-FIX-23, and the reason it did not exist before is worth keeping: A-16 was
 * wired in phase 0 and its spec has been green ever since, because `a16.spec.tsx` stubs
 * `fetch` — so the screen POSTed a membership to a route nobody served, against a schema
 * nobody had declared, and the whole build agreed it worked. `gates/p1/wired-routes-exist.spec.ts`
 * found it by reading the paths `app/src/api/tags.ts` calls and matching them against the
 * real router.
 */

/**
 * What a tag may hang off. `contract` is first-class and that is the whole of PD-10:
 * عتويل is «يوجد بصمة» on ONE of his two posts, and a person-level tag could not say so.
 * Attendance type is never a tag — it is a mandatory column on the contract (third
 * meeting §5.4), so that a targeting rule and the employment record cannot disagree.
 */
export const TAG_SUBJECT_KINDS = ['person', 'contract', 'record', 'department'] as const
export type TagSubjectKind = (typeof TAG_SUBJECT_KINDS)[number]

export const TAG_SYSTEM_KINDS = ['ready_medical', 'ready_safety', 'ready_equipment'] as const
export type TagSystemKind = (typeof TAG_SYSTEM_KINDS)[number]

export const createTagSchema = z.object({
  name_ar: nameAr,
  description: z.string().max(500).nullable().default(null),
  system_kind: z.enum(TAG_SYSTEM_KINDS).nullable().default(null),
  /** At least one, because a tag that applies to nothing can be granted to nobody. */
  applies_to: z.array(z.enum(TAG_SUBJECT_KINDS)).min(1),
}).superRefine((tag, ctx) => {
  if (tag.system_kind !== null && !tag.applies_to.includes('contract')) {
    ctx.addIssue({ code: 'custom', path: ['system_kind'], message: 'readiness tags must apply to contracts' })
  }
})
export type CreateTagInput = z.infer<typeof createTagSchema>

export const updateTagSystemKindSchema = z.object({
  system_kind: z.enum(TAG_SYSTEM_KINDS).nullable(),
})
export type UpdateTagSystemKindInput = z.infer<typeof updateTagSystemKindSchema>

/**
 * A membership is DATED, and `valid_from` is required for the reason `tag_membership`
 * exists at all: a rule that targets a tag must resolve a closed month the way it resolved
 * then (AD-2), and «he has the tag now» cannot answer that.
 *
 * `reason` is required here and nullable in the column. A membership granted with no
 * reason is the untraceable adjustment BR-16 exists to stop, and the API is where that is
 * enforced — the column stays nullable because migration 0006 predates the rule and the
 * seed writes rows the seed can account for.
 */
export const createTagMembershipSchema = z.object({
  subject_kind: z.enum(TAG_SUBJECT_KINDS),
  subject_ref: z.string().min(1).max(64),
  valid_from: z.iso.date(),
  valid_to: z.iso.date().nullable().default(null),
  reason: reasonText,
})
export type CreateTagMembershipInput = z.infer<typeof createTagMembershipSchema>

/**
 * Ending a membership CLOSES its interval; it never deletes the row (INV-10). A tag a man
 * used to carry is why a rule resolved the way it did in a month that is now closed, and a
 * row that vanished takes the explanation with it.
 */
export const closeTagMembershipSchema = z.object({
  valid_to: z.iso.date(),
  reason: reasonText,
})
export type CloseTagMembershipInput = z.infer<typeof closeTagMembershipSchema>
