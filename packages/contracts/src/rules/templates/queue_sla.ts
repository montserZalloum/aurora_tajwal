import { z } from 'zod'
import { QUEUE_KINDS, type QueueKind } from '../../attendance/enums.js'
import { templateEnabled } from './common.js'

/**
 * Queue SLAs, per review-queue kind (PRD §4.3, third meeting §1.3, phase-3 spec §2.13).
 *
 * ## The kind cannot be targeted, and P3-T02 said it could
 *
 * This file's own header, written in wave 0, said the queue kind is selected «through the
 * rules engine's own targeting (`review_queue_kind` as a targeting attribute)». There is no
 * such attribute. `TARGETING_ATTRS` is fourteen names and the set is CLOSED by design — a
 * condition on anything else is a 422 at save time — and every one of the fourteen is a
 * property of a PERSON or their contract, because that is what the resolver resolves for and
 * what `toSql()` compiles a cohort query against. A queue kind is not a property of an
 * employee, so adding it would put a dimension in the subject vector that the population
 * query has no column for.
 *
 * Left alone, the consequence was not a compile error but a WRONG NUMBER: one `queue_sla`
 * rule would resolve for a cohort and carry one `blocks_close`, so all twenty-nine kinds would
 * share it. PRD §4.3 needs most `false` and five `true`, and `queue-sla-escalation.spec.ts`
 * asserts exactly that split («`blocks_close` is true for `unauthorised_overtime`, false for
 * `unpaired_punch` by default»). Uniform `false` closes a month over unauthorised overtime;
 * uniform `true` stops every month on an unpaired punch. PD-122.
 *
 * ## So the kind is a PARAMETER dimension, not a targeting one
 *
 * One rule resolves per cohort — which is what `review_queue_item.queue_sla_rule_id`
 * (a single FK) already assumed — and it carries the whole §4.3 table:
 *
 *   - the three scalars are the answer for EVERY kind, and 48 h / department head / false
 *     is the answer for all but the six blocking kinds (spec §3 and PD-542);
 *   - `by_kind` names only the kinds that differ.
 *
 * Written the other way round — an exhaustive `Record<QueueKind, …>` — every rule would carry
 * sixty values of which fifty-four are identical, in five rule sets, and A-10 would render a
 * table whose rows are indistinguishable. This repo has already deleted one parameter for
 * being configuration that can only mislead (`grace_policy.daily_cap_minutes`), and a
 * default restated twenty times is the same defect with better spelling.
 *
 * PHASE 5 (PD-358): the blocking set grows from two to five — spec §3's last table row
 * adds `negative_net`, `tax_brackets_missing` and `roster_exceeds_nominal`. Because the
 * GENERATED DEFAULT of `by_kind` changes, `queue_sla` is versioned: v1 (two blocking
 * kinds), v2 (five), and v3 (six, including `classification_missing` with its visibility
 * recipient) are frozen. PD-661 adds `cross_contract_overlap` in v4; G-93 adds the
 * sick-leave attendance conflict in v5. V4 therefore has seven blocking kinds and v5 has
 * eight. A v1–v4 rule keeps its historical answer (AD-2).
 *
 * The cost is that `by_kind` is REPLACED, not merged, when a site profile overrides it —
 * rule parameters merge as flat JSON, one level deep (spec §2.2). That is stated here and
 * asserted in the seed's own gate, and it is the right trade: the alternative is a deep merge
 * nothing else in the engine does, where a profile could no longer say «here, nothing blocks
 * the close» without deleting keys it cannot see.
 *
 * `resolveQueueSla()` below is the ONE place the fallback is applied. The escalation job, the
 * detector that stamps `due_at`, phase 5's close gate and T-7's kind rail all read it, so a
 * kind's answer cannot differ between the screen that shows it and the job that acts on it.
 *
 * ## Renames kept from wave 0
 *
 * `hours` → `due_after_hours` and `escalate_to` → `escalates_to_role`, the names PRD §4.3 and
 * spec §3 both use — and because `hours` beside `blocks_close` in a merged parameter blob
 * reads as «how many hours does this block for».
 *
 * The seed went from NINE blocking kinds to TWO, and one of the two is a kind the prototype
 * does NOT block on (`negative_rest_gap`, PD-120). Spec §6's phrasing — «the prototype's other
 * `true`s are dropped» — hides that second half: it is a flip, not a subtraction, and it was a
 * visible behavioural change in P-1 and P-11 where the close gate went from nine reasons to two.
 * Phase 5 adds the three spec §3 names, so v2 blocks on five.
 */

/**
 * What one kind may say differently. Every field is OPTIONAL and an absent field means «the
 * rule's own scalar», so an override says only what it changes — an entry of `{}` is legal and
 * means «this kind is ordinary», which is worth being able to write down explicitly. `notify_role`
 * adds visibility on breach without changing the one owner role.
 */
export const queueSlaKindOverride = z.strictObject({
  due_after_hours: z.int().min(1).max(720).optional(),
  escalates_to_role: z.string().min(1).optional(),
  blocks_close: z.boolean().optional(),
  notify_role: z.string().min(1).optional(),
})
export type QueueSlaKindOverride = z.infer<typeof queueSlaKindOverride>

/**
 * The blocking kinds, as a value the seed, the resolver and the tests all read. Phase 3's
 * two, phase 5's three (spec §3, last table row), PD-542's classification coverage gate,
 * and PD-661's cross-contract overlap gate all stop the close.
 */
export const QUEUE_KINDS_BLOCKING_CLOSE = [
  'unauthorised_overtime',
  'negative_rest_gap',
  'negative_net',
  'tax_brackets_missing',
  'roster_exceeds_nominal',
  'classification_missing',
  'cross_contract_overlap',
  'sick_leave_attendance_conflict',
] as const satisfies readonly QueueKind[]

/**
 * The shipped table: twenty-four kinds ordinary, eight blocking. Written as a function rather than
 * a literal so `QUEUE_KINDS_BLOCKING_CLOSE` is the single source of the split — a new blocking
 * kind is one line, in one place, and the default and the assertion cannot disagree.
 */
function defaultByKind(): Record<string, QueueSlaKindOverride> {
  const defaults = Object.fromEntries(
    QUEUE_KINDS_BLOCKING_CLOSE.map((kind) => [kind, { blocks_close: true }]),
  ) as Record<string, QueueSlaKindOverride>
  defaults.classification_missing = {
    escalates_to_role: 'payroll_accountant',
    due_after_hours: 24,
    blocks_close: true,
    notify_role: 'project_manager',
  }
  return defaults
}

export const queueSlaParameters = z.strictObject({
  enabled: templateEnabled,
  /** From detection to `due_at`, for any kind `by_kind` does not name. PRD §4.3's 48 h. */
  due_after_hours: z.int().min(1).max(720).default(48),
  /** The role an overdue item escalates to. «department head» is PRD §4.3's default for all. */
  escalates_to_role: z.string().min(1).default('department_head'),
  /**
   * Whether an unresolved item stops the accounting period closing — the DEFAULT for a kind
   * `by_kind` does not name, and `false` is the only safe default: a kind nobody has thought
   * about should not silently hold a month open.
   */
  blocks_close: z.boolean().default(false),
  /**
   * Per-kind exceptions to the three above. Replaced wholesale on override (see the header);
   * an absent kind is not «no SLA», it is the scalars, so every queue kind always
   * resolves — which is what spec §3's «every queue kind has one» asks for, made structural
   * rather than checked.
   */
  // A GETTER, not a literal: `.default(value)` hands every parse the same object, and the
  // seed writes this blob into five rule sets. One caller mutating its map would move the
  // default under the other four.
  by_kind: z.partialRecord(z.enum(QUEUE_KINDS), queueSlaKindOverride).default(() => defaultByKind()),
})
export type QueueSlaParameters = z.infer<typeof queueSlaParameters>

/** One kind's answer, with the fallback already applied — never nullable, never partial. */
export type ResolvedQueueSla = {
  due_after_hours: number
  escalates_to_role: string
  blocks_close: boolean
}

/**
 * The kind's answer from a resolved `queue_sla` rule's merged parameters.
 *
 * Takes the already-merged parameter blob (the rule's own values over its template's defaults,
 * exactly what `mergedParameters()` and the resolver hand out), so it has no opinion about
 * rule resolution and can be called from a test, a job, a controller or the seed.
 */
export function resolveQueueSla(
  parameters: QueueSlaParameters,
  kind: QueueKind,
): ResolvedQueueSla {
  const override = parameters.by_kind[kind] ?? {}
  return {
    due_after_hours: override.due_after_hours ?? parameters.due_after_hours,
    escalates_to_role: override.escalates_to_role ?? parameters.escalates_to_role,
    blocks_close: override.blocks_close ?? parameters.blocks_close,
  }
}
