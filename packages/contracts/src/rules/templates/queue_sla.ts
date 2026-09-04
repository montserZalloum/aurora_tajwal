import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Queue SLAs, per review-queue kind (PRD §4.3, third meeting §1.3, phase-3 spec §2.13).
 *
 * WIDENED IN PHASE 3: `blocks_close` was missing, and it is the parameter with money
 * behind it. PRD §4.3 is explicit — «48 h, department head, `blocks_close = false`
 * except `unauthorised_overtime` and `negative_rest_gap`» — and phase 5's accounting
 * close reads it. Without it here, the close has no configurable answer to «what stops
 * a month closing» and the nine `true`s the prototype ships would have become the
 * shipped behaviour by default.
 *
 * The seed goes from NINE blocking kinds to TWO, and one of the two is a kind the
 * prototype does NOT block on (`negative_rest_gap`, PD-120). Spec §6's phrasing —
 * «the prototype's other `true`s are dropped» — hides that second half: it is a flip,
 * not a subtraction, and it is a visible behavioural change in P-1 and P-11 where the
 * close gate goes from nine reasons to two.
 *
 * `hours` → `due_after_hours` and `escalate_to` → `escalates_to_role`, renamed to the
 * names PRD §4.3 and spec §3 both use — and because `hours` beside `blocks_close` in a
 * merged parameter blob reads as «how many hours does this block for».
 *
 * A rule of this kind targets ONE queue kind through the rules engine's own targeting
 * (`review_queue_kind` as a targeting attribute); the kind is not a parameter here,
 * for the same reason a site is not.
 */
export const queueSlaParameters = z.strictObject({
  enabled: templateEnabled,
  /** From detection to `due_at`. 48 h is PRD §4.3's default for every kind. */
  due_after_hours: z.int().min(1).max(720).default(48),
  /** The role an overdue item escalates to. «department head» is the default for all. */
  escalates_to_role: z.string().default('department_head'),
  /**
   * Whether an unresolved item of this kind stops the accounting period closing.
   * FALSE for eighteen of the twenty kinds. The two exceptions are money that has not
   * been decided: overtime nobody authorised, and a rest gap that came out negative.
   */
  blocks_close: z.boolean().default(false),
})
export type QueueSlaParameters = z.infer<typeof queueSlaParameters>

/** PRD §4.3's two exceptions, as a value the seed and the tests both read. */
export const QUEUE_KINDS_BLOCKING_CLOSE = [
  'unauthorised_overtime',
  'negative_rest_gap',
] as const
