import { z } from 'zod'
import { SCOPE_LEVELS, type ScopeLevel } from './scope.js'

/**
 * Layer 1 targeting (PRD §4.1, third meeting §4.2).
 *
 * The attribute set is CLOSED. A condition on anything else is a 422 at save time,
 * not a rule that silently matches nothing. An open attribute set is how a rule
 * engine becomes a query language nobody can reason about — and, more practically,
 * how the completeness check stops being able to enumerate cohorts, which is the
 * exact failure the previous vendor shipped (third meeting §5.3).
 *
 * `person` is in the set because per-employee decisions are real (requirements §9.2)
 * and the honest place for them is a rule at scope_level = person, visible to the
 * completeness check and the trace — not a hidden column somewhere.
 *   person `in`     — only these people.
 *   person `not_in` — everyone matching the rest, except these.
 * Both make the rule person-scoped.
 *
 * ## Two semantics the compiler must get identically right (PD-22, PD-23)
 *
 * **An absent attribute satisfies a negative condition.** If a subject has no
 * `department`, then `department not_in ['X']` MATCHES. In JavaScript that falls out
 * naturally; in SQL it does not — `col <> ALL(...)` is NULL for a NULL column and the
 * row silently drops out. The SQL side must therefore be written
 * `(col IS NULL OR col <> ALL(...))`, and `not` groups must be NULL-safe throughout.
 * This is not a technicality: `not_in` means "everyone matching the rest, except
 * these" (third meeting §4.2), and someone with no department is part of everyone.
 * The two halves disagreeing here is how the completeness check reports gaps that
 * are not gaps and misses ones that are.
 *
 * **`between` is half-open, `[from, to)`, and `to: null` is open-ended.** The same
 * convention as every dated table in the schema (CONVENTIONS §3's
 * `daterange(valid_from, valid_to, '[)')`). A closed upper bound is how two "current"
 * periods end up both matching on the same day.
 *
 * ## `fingerprint_exempt` is an attribute, not a behaviour (FR-EMP-11)
 *
 * The exempt cohort's four pay properties — fixed salary, no overtime, no rest
 * entitlement, allowances allowed — are the `fingerprint_exempt_policy` rule kind's
 * (PRD §4.3, phase 5). What belongs in the attribute set is only the flag such a rule
 * targets: `person.fingerprint_exempt`, BOOLEAN NOT NULL DEFAULT false
 * (`0103_identity.sql`), which the contract cohort source resolves from the real column
 * (phase-1 spec §2.6, §3). v1.0 carried the column and stopped there; a column alone
 * gives the category none of its properties and is invisible to the completeness check
 * (PRD §1257).
 *
 * It is the ONLY boolean in the vector. Both halves of the compiler stringify before
 * comparing, so `{attr: 'fingerprint_exempt', op: 'eq', value: true}` and the same
 * condition written `value: 'true'` are one condition — Postgres renders a boolean
 * `'true'` / `'false'`, which is exactly what `String(true)` gives in memory.
 */

export const TARGETING_ATTRS = [
  'legal_entity',
  'client',
  'commercial_contract',
  'site',
  'department',
  'contract_type',
  'attendance_type',
  'job_title',
  'grade',
  'nationality',
  'tag',
  'fingerprint_exempt',
  'date_range',
  'person',
] as const

export type TargetingAttr = (typeof TARGETING_ATTRS)[number]

/** The Arabic name of each closed targeting attribute. */
export const TARGETING_ATTR_LABEL_AR = {
  legal_entity: 'الكيان القانوني',
  client: 'العميل',
  commercial_contract: 'العقد التجاري',
  site: 'الموقع',
  department: 'القسم',
  contract_type: 'نوع العقد',
  attendance_type: 'نوع الدوام',
  job_title: 'المسمى الوظيفي',
  grade: 'الدرجة',
  nationality: 'الجنسية',
  fingerprint_exempt: 'معفى من البصمة',
  tag: 'التاغ',
  date_range: 'المدى الزمني',
  person: 'شخص محدد',
} as const satisfies Record<TargetingAttr, string>

export const TARGETING_OPS = ['eq', 'in', 'not_in', 'between', 'has', 'lacks'] as const
export type TargetingOp = (typeof TARGETING_OPS)[number]

/**
 * Which scope level an attribute puts a rule at. The organisational attributes climb
 * the chain; the descriptive ones (contract type, grade, nationality, tag, fingerprint
 * exemption) refine a rule without making it more specific in the scope sense, so a
 * site rule still beats a system-wide "all night-shift workers" rule. `record` has no
 * targeting attribute: a record-level deviation is an `override`, which is a reasoned
 * action with an approver, not a rule.
 */
export const ATTR_SCOPE_LEVEL: Record<TargetingAttr, ScopeLevel> = {
  legal_entity: SCOPE_LEVELS.system,
  client: SCOPE_LEVELS.client,
  commercial_contract: SCOPE_LEVELS.commercial_contract,
  site: SCOPE_LEVELS.site,
  department: SCOPE_LEVELS.department,
  date_range: SCOPE_LEVELS.period,
  person: SCOPE_LEVELS.person,
  contract_type: SCOPE_LEVELS.system,
  attendance_type: SCOPE_LEVELS.system,
  job_title: SCOPE_LEVELS.system,
  grade: SCOPE_LEVELS.system,
  nationality: SCOPE_LEVELS.system,
  tag: SCOPE_LEVELS.system,
  /** Descriptive: the exempt cohort is a population, not a rung on the scope chain. */
  fingerprint_exempt: SCOPE_LEVELS.system,
}

const scalar = z.union([z.string(), z.number(), z.boolean()])

export const dateRangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
})

export const conditionSchema = z
  .object({
    attr: z.enum(TARGETING_ATTRS),
    op: z.enum(TARGETING_OPS),
    value: z.union([scalar, z.array(scalar), dateRangeSchema]),
  })
  .superRefine((condition, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['op'] })

    if (condition.attr === 'tag') {
      if (!['has', 'lacks'].includes(condition.op)) {
        fail(`tag supports has | lacks, not ${condition.op}`)
      }
      return
    }
    if (condition.op === 'has' || condition.op === 'lacks') {
      fail(`${condition.op} applies to tag only, not ${condition.attr}`)
      return
    }
    if (condition.attr === 'date_range') {
      if (condition.op !== 'between') fail('date_range supports between only')
      else if (!dateRangeSchema.safeParse(condition.value).success) {
        ctx.addIssue({ code: 'custom', message: 'between needs {from, to}', path: ['value'] })
      }
      return
    }
    if (condition.op === 'between') {
      fail('between applies to date_range only')
      return
    }
    if ((condition.op === 'in' || condition.op === 'not_in') && !Array.isArray(condition.value)) {
      ctx.addIssue({ code: 'custom', message: `${condition.op} needs a list`, path: ['value'] })
    }
    if (condition.op === 'eq' && Array.isArray(condition.value)) {
      ctx.addIssue({ code: 'custom', message: 'eq needs a single value', path: ['value'] })
    }
  })

export type Condition = z.infer<typeof conditionSchema>

export type Group = { all: Node[] } | { any: Node[] } | { not: Node }
export type Node = Group | Condition

export const nodeSchema: z.ZodType<Node> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(nodeSchema).min(1) }),
    z.object({ any: z.array(nodeSchema).min(1) }),
    z.object({ not: nodeSchema }),
    conditionSchema,
  ]),
)

export const targetingSchema: z.ZodType<Group> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(nodeSchema).min(1) }),
    z.object({ any: z.array(nodeSchema).min(1) }),
    z.object({ not: nodeSchema }),
  ]),
)

export type Targeting = Group

/** The attribute vector a rule is resolved against (spec §2.1). */
export type TargetingSubject = {
  legal_entity: string
  client?: string
  commercial_contract?: string
  site?: string
  department?: string
  contract_type?: string
  attendance_type?: string
  job_title?: string
  grade?: string
  nationality?: string
  /** FR-EMP-11, the flag only — the pay behaviour is the fingerprint_exempt_policy rule. */
  fingerprint_exempt?: boolean
  /** Tag ids from live tag memberships. */
  tags: readonly string[]
  person_id?: string
  /** The business date the resolution is as-of. */
  date: string
}

/** Every condition in a targeting tree, in document order. */
export function conditionsOf(node: Node): Condition[] {
  if ('all' in node) return node.all.flatMap(conditionsOf)
  if ('any' in node) return node.any.flatMap(conditionsOf)
  if ('not' in node) return conditionsOf(node.not)
  return [node]
}

/**
 * The scope level a targeting tree implies: the most specific attribute it mentions.
 * A rule's declared `scope_level` must equal this, and the API rejects it otherwise.
 */
export function scopeLevelOf(targeting: Targeting): ScopeLevel {
  return conditionsOf(targeting).reduce<ScopeLevel>(
    (level, condition) =>
      ATTR_SCOPE_LEVEL[condition.attr] > level ? ATTR_SCOPE_LEVEL[condition.attr] : level,
    SCOPE_LEVELS.system,
  )
}
