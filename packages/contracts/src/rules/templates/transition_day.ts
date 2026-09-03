import { z } from 'zod'
import { TRANSITION_DAY_RULES } from '../../rostering/cycle.js'
import { templateEnabled } from './common.js'

/**
 * The day a worker flips between patterns (FR-ROS-6b, third meeting س6, PD-9): what
 * happens on the day the roster turns over, and where the cut falls.
 *
 * All three strategies write a `transition_day_override` row, which both projections read
 * FIRST — without it the EXCLUDE on `pattern_assignment` gives the flip date to exactly one
 * segment and the outgoing hours vanish from المطلوب at every flip (PRD §5.2.2 v1.1).
 *
 *   `split_at_handover`  ONE nominal day of the OUTGOING shift, split at that shift's own
 *                        handover moment (PD-69). Phosphate's morning 06:00–18:00 @ 12:00
 *                        gives 6 + 6, and a handover on the window's edge transfers the
 *                        whole day. The shipped default, and what س6 ships against.
 *   `double_shift`       the outgoing pattern's day PLUS the incoming pattern's day
 *                        (PD-70) — eighteen hours where a full day meets a boundary
 *                        half-day. It raises FR-ATT-9's >16 h alert in phase 3 and does
 *                        NOT block: a flip is a decision somebody with the authority made,
 *                        and an alert that blocks it is an alert that gets worked around.
 *   `enforced_rest`      zero hours, `day_kind = 'rest'`.
 *
 * The enum was one member wide until P2-T02. `spec.md` §3's own table says this kind ships
 * all three in phase 2, and a rule whose parameter can only say what the code already does
 * by default is a configuration point that configures nothing. NOTE FOR A REDEPLOY:
 * `templateId(kind)` keys on the kind alone and the seed inserts `ON CONFLICT DO NOTHING`,
 * so an existing database keeps the old one-member `parameter_schema` — phase 2's preflight
 * runs `pnpm db:reset` for this reason among others.
 */
export const transitionDayParameters = z.strictObject({
  enabled: templateEnabled,
  strategy: z.enum(TRANSITION_DAY_RULES).default('split_at_handover'),
})
export type TransitionDayParameters = z.infer<typeof transitionDayParameters>
