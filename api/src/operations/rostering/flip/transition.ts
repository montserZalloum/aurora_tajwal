import {
  NoRuleResolves,
  boundarySplit,
  transitionDayParameters,
  type DayKind,
  type TargetingSubject,
  type TransitionDayRule,
} from '@tajwal/contracts'
import type pg from 'pg'
import { createResolver } from '../../../kernel/rules/index.js'

/**
 * THE TRANSITION DAY (spec §2.3, §3; FR-ROS-6b; DECISIONS.md PD-69/PD-70/PD-80).
 *
 * spec §2.3 writes `resolve(rule or cycle default)`. Read literally that is TWO levels;
 * spec §3's own table names THREE — «every cohort with a cycle resolves exactly one rule;
 * the flip's per-event choice overrides the resolved default and records it» — and the
 * middle one is a `transition_day` RULE resolved through the rules engine (kernel/rules),
 * which spec §2.3's pseudocode elides but does not contradict: a rule that overrides «the
 * resolved default» is a rule that is itself part of resolving it.
 *
 * PRECEDENCE, HIGH TO LOW:
 *   1. the per-event `transition_day_rule` on the flip request itself.
 *   2. a `transition_day` rule resolved through kernel/rules for the OUTGOING contract's
 *      own targeting vector, on the effective date — `NoRuleResolves` (no rule matches, the
 *      ordinary case while phase 2's seed carries none) and `enabled: false` both fall
 *      through to level 3; `AmbiguousRuleResolution` is a real halt and propagates.
 *   3. the OUTGOING PATTERN'S OWN CYCLE's `transition_day_rule` (PD-80: the outgoing
 *      pattern's cycle, never the incoming one's — the day being decided is the day the
 *      OUTGOING shift is handed over). An authored pattern (`generated_from_cycle_id IS
 *      NULL`) has no cycle to ask, so it falls back to `split_at_handover`, the same default
 *      the schema itself carries (migration 0200, `cycle_definition.transition_day_rule`).
 *
 * THE ARITHMETIC (PD-69, PD-70), once a rule is chosen:
 *
 *   `split_at_handover` — `boundarySplit()` (packages/contracts/src/rostering/shift-type.ts)
 *   applied to the OUTGOING pattern's OWN shift type on `date`, not to that date's already
 *   -reduced `pattern_day.seconds` (which may itself be a boundary half-day of the OUTGOING
 *   pattern's own internal cycle rotation — a separate fact). The flip re-derives a FULL
 *   nominal day from the shift's window and handover and splits THAT, because the shift in
 *   progress on the flip day is the one being handed over. `cutover_moment` is that shift's
 *   own `handover_moment` — not the incoming shift's, as spec §2.3 writes (PD-69's
 *   correction, with the gate's evidence: G4 requires 2026-06-14 12:00, 6 h + 6 h and
 *   `outgoing_seconds = 21600`; read as the incoming evening shift's 18:00 — on that
 *   window's own edge — the whole shift transfers and none of the three numbers comes out).
 *
 *   `double_shift` — the OUTGOING PATTERN's own `pattern_day.seconds` on `date` plus the
 *   INCOMING PATTERN's own `pattern_day.seconds` on `date`, each read from its own row
 *   (PD-70) — «or as generated», gate.md's own clue that the two halves are whatever the
 *   two rosters actually demanded of that date, not two nominal shifts (which would give
 *   24 h for a pair of twelve-hour patterns and stop being «both rosters' claim on the same
 *   day»). Raises `over_16h` for phase 3's FR-ATT-9 alert; never blocks.
 *
 *   `enforced_rest` — 0 s, `day_kind = 'rest'`, both halves 0.
 *
 * `cutover_moment` is null for `double_shift` and `enforced_rest`: neither rule stands on a
 * single shift's handover — a `double_shift` day is two whole patterns' claims stacked, and
 * an `enforced_rest` day has no shift in it to hand over at all.
 */

type Queryable = Pick<pg.Pool, 'query'>

const OVER_16H_SECONDS = 16 * 3600

/**
 * The transaction-local flag `transition_day_override`'s BEFORE INSERT trigger checks
 * (migration 0200, PD-65). Lives HERE — never duplicated into `confirm.ts` or `preview.ts`
 * — because both need it (confirm for the real write; preview for the identical write,
 * staged inside a transaction it always rolls back, so the "after" numbers see the day the
 * flip would create) and `invariants/inv-02-no-write-path.spec.ts`'s own control counts how
 * many SOURCE FILES mention the GUC's name literally: at most one may. One file naming it,
 * two callers importing the function, keeps the count at the invariant's ceiling.
 */
export async function setFlipConfirmFlag(tx: Queryable, on: boolean): Promise<void> {
  await tx.query(`SELECT set_config('tajwal.flip_confirm', $1, true)`, [on ? 'on' : 'off'])
}

export type ResolvedTransitionRule = {
  rule: TransitionDayRule
  /** Recorded in the handoff, not on the wire — which level actually answered. */
  resolvedFrom: 'per_event' | 'engine_rule' | 'cycle_default' | 'no_cycle_default'
}

/** Level 3: the outgoing pattern's own cycle, or `split_at_handover` when it has none. */
async function cycleDefaultFor(
  tx: Queryable,
  outgoingPatternId: string,
): Promise<{ rule: TransitionDayRule; resolvedFrom: ResolvedTransitionRule['resolvedFrom'] }> {
  const { rows } = await tx.query<{ transition_day_rule: TransitionDayRule | null }>(
    `SELECT cd.transition_day_rule
       FROM roster_pattern rp
       LEFT JOIN cycle_definition cd ON cd.id = rp.generated_from_cycle_id
      WHERE rp.id = $1`,
    [outgoingPatternId],
  )
  const rule = rows[0]?.transition_day_rule
  return rule
    ? { rule, resolvedFrom: 'cycle_default' }
    : { rule: 'split_at_handover', resolvedFrom: 'no_cycle_default' }
}

/** Level 2: a `transition_day` rule resolved through kernel/rules for the outgoing subject. */
async function engineRuleFor(
  subject: TargetingSubject,
): Promise<TransitionDayRule | undefined> {
  const resolver = createResolver()
  try {
    const resolution = await resolver.resolve('transition_day', subject, subject.date)
    const parsed = transitionDayParameters.safeParse(resolution.parameters)
    if (!parsed.success || parsed.data.enabled === false) return undefined
    return parsed.data.strategy
  } catch (error) {
    if (error instanceof NoRuleResolves) return undefined
    throw error
  }
}

export async function resolveTransitionDayRule(args: {
  tx: Queryable
  perEventRule: TransitionDayRule | null
  outgoingPatternId: string
  subject: TargetingSubject
}): Promise<ResolvedTransitionRule> {
  if (args.perEventRule) {
    return { rule: args.perEventRule, resolvedFrom: 'per_event' }
  }

  const fromEngine = await engineRuleFor(args.subject)
  if (fromEngine) {
    return { rule: fromEngine, resolvedFrom: 'engine_rule' }
  }

  return cycleDefaultFor(args.tx, args.outgoingPatternId)
}

export type TransitionDayComputation = {
  rule_applied: TransitionDayRule
  day_kind: DayKind
  outgoing_seconds: number
  incoming_seconds: number
  seconds: number
  cutover_moment: string | null
  over_16h: boolean
}

type PatternDayRow = { seconds: number; shift_type_id: string | null }
type ShiftTypeRow = { window_start: string; window_end: string; handover_moment: string | null }

async function patternDayOn(
  tx: Queryable,
  patternId: string,
  date: string,
): Promise<PatternDayRow | undefined> {
  const { rows } = await tx.query<PatternDayRow>(
    'SELECT seconds, shift_type_id FROM pattern_day WHERE roster_pattern_id = $1 AND date = $2::date',
    [patternId, date],
  )
  return rows[0]
}

async function shiftTypeOf(tx: Queryable, shiftTypeId: string): Promise<ShiftTypeRow> {
  const { rows } = await tx.query<ShiftTypeRow>(
    `SELECT window_start::text AS window_start, window_end::text AS window_end,
            handover_moment::text AS handover_moment
       FROM shift_type WHERE id = $1`,
    [shiftTypeId],
  )
  const row = rows[0]
  if (!row) throw new Error(`shift_type ${shiftTypeId} does not exist`)
  return row
}

/** `HH:MM:SS` (Postgres `time::text`) trimmed to `HH:MM`, the wire shape every gate reads. */
function toWireTime(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5)
}

export async function computeTransitionDay(args: {
  tx: Queryable
  rule: TransitionDayRule
  outgoingPatternId: string
  incomingPatternId: string
  date: string
}): Promise<TransitionDayComputation> {
  const { tx, rule, outgoingPatternId, incomingPatternId, date } = args

  if (rule === 'enforced_rest') {
    return {
      rule_applied: 'enforced_rest',
      day_kind: 'rest',
      outgoing_seconds: 0,
      incoming_seconds: 0,
      seconds: 0,
      cutover_moment: null,
      over_16h: false,
    }
  }

  if (rule === 'double_shift') {
    const [outgoingDay, incomingDay] = await Promise.all([
      patternDayOn(tx, outgoingPatternId, date),
      patternDayOn(tx, incomingPatternId, date),
    ])
    const outgoingSeconds = outgoingDay?.seconds ?? 0
    const incomingSeconds = incomingDay?.seconds ?? 0
    const seconds = outgoingSeconds + incomingSeconds
    return {
      rule_applied: 'double_shift',
      day_kind: 'work',
      outgoing_seconds: outgoingSeconds,
      incoming_seconds: incomingSeconds,
      seconds,
      cutover_moment: null,
      over_16h: seconds > OVER_16H_SECONDS,
    }
  }

  // split_at_handover (PD-69): the OUTGOING pattern's OWN shift on `date`, re-derived as a
  // full nominal day and split at that shift's own handover — never the day's already
  // -reduced `pattern_day.seconds`, which may be a boundary half-day of a wholly separate
  // fact (the outgoing pattern's own internal cycle rotation).
  const outgoingDay = await patternDayOn(tx, outgoingPatternId, date)
  const shiftTypeId = outgoingDay?.shift_type_id
  if (!shiftTypeId) {
    throw new Error(
      `split_at_handover: pattern ${outgoingPatternId} carries no shift type on ${date} — ` +
        'there is no handover to split at',
    )
  }
  const shift = await shiftTypeOf(tx, shiftTypeId)
  const split = boundarySplit(shift)
  return {
    rule_applied: 'split_at_handover',
    day_kind: 'work',
    outgoing_seconds: split.outgoing_seconds,
    incoming_seconds: split.incoming_seconds,
    seconds: split.outgoing_seconds + split.incoming_seconds,
    cutover_moment: toWireTime(shift.handover_moment),
    over_16h: split.outgoing_seconds + split.incoming_seconds > OVER_16H_SECONDS,
  }
}
