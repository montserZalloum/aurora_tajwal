import { z } from 'zod'
import { id } from '../common.js'
import type { TraceStepLayer } from '../trace.js'
import { scopeName } from './api.js'
import { midnightSplitSource } from './source.js'

/**
 * The classification trace step kinds (phase-4 spec §2.10), stored in
 * `resolution_trace.steps` — classification shares phase 0's partitioned table
 * and `GET /traces/{id}` endpoint (spec §4), so the step SHAPE mirrors
 * `ResolutionTraceStep` (`rules/trace.ts`) field for field and only the `kind`
 * vocabulary is new.
 *
 * The wire conventions of `rules/trace.ts` hold here unchanged: money as a
 * string, HOURS AS SECONDS, counts as numbers — and this module's stronger law
 * on top: no step ever carries a JOD value (§2.6); the `rule` steps name
 * `rule_id`, scope and `because`, and the `output` step carries the buckets in
 * seconds with `Hours.toDecimalHours()` strings beside them.
 *
 * P4-FIX-03 makes the step a KIND-DISCRIMINATED union so §2.10's audit contract is
 * enforced by construction: a `rule` step REQUIRES a nonempty `matched` candidate
 * list (each entry a `MatchedRule`) and a `ruleId` equal to the one winner; a
 * `split` step REQUIRES both `defaultSource` and `chosenSource`; every other kind
 * carries neither (their `strictObject` members have no such key). The union's
 * superRefine rejects the internally contradictory `rule` case — a `matched` list
 * that does not name exactly one winner, or a `ruleId` that disagrees with it.
 */
export const CLASSIFICATION_TRACE_STEP_KINDS = [
  'input',
  'rule',
  'formula',
  'split',
  'authorisation',
  'output',
] as const
export type ClassificationTraceStepKind = (typeof CLASSIFICATION_TRACE_STEP_KINDS)[number]
export const classificationTraceStepKind = z.enum(CLASSIFICATION_TRACE_STEP_KINDS)

/**
 * One candidate a `rule` step's resolution considered (spec §2.10, §2.6): the
 * rule's id, the scope level it was found at (`scopeName`, the vocabulary
 * `ResolvedRule` already uses), the candidate's declared `priority` (the second sort
 * key after scope level, PRD §4.2), the `because` chain, and whether it is the winner.
 * The step carries the whole list in `matched`; more than one entry is what makes
 * the frontend emit a second استهداف/أولوية pair (spec §2.10, §5).
 *
 * `priority` is required and integer: without it the step says a rule won the scope
 * comparison but not the priority order that decided same-scope candidates, which is
 * exactly the audit question a tie investigation asks (P4-FIX-04).
 *
 * Strict on purpose: an unknown field is a schema the resolver believed it wrote,
 * not one a renderer should be taught to guess at.
 */
export const matchedRuleSchema = z.strictObject({
  rule_id: id,
  scope: scopeName,
  priority: z.int(),
  because: z.string().min(1),
  won: z.boolean(),
})
export type MatchedRule = z.infer<typeof matchedRuleSchema>

/**
 * The fields every §2.10 step carries, whatever its kind. `ruleSetVersion` stays
 * optional exactly as the phase-0 `ResolutionTraceStep` contract has it; `ruleId`
 * is declared per member because a `rule` step REQUIRES it.
 */
const classificationTraceStepFields = {
  label: z.string().min(1),
  /**
   * Where the value came from, PRD §4.5 style: `attendance_record#…`,
   * `pattern_day#…` / `transition_day_override#…`, `overtime_authorization#…`,
   * `midnight_ph_decision#…`, or the scope string (`scope=person(…) > scope=site(…)`).
   */
  from: z.string().min(1),
  /** Hours as SECONDS, counts as numbers, ratios as decimal strings — never a JOD value. */
  value: z.string().optional(),
  unit: z.string().optional(),
  /** For `formula`/`split`: the expression as evaluated, e.g. `basic = MIN(50400, 43200)`. */
  expr: z.string().optional(),
  ruleSetVersion: z.number().optional(),
} as const

/**
 * A `rule` step (spec §2.10): one resolved rule kind with its candidate list and its
 * winner. `ruleId` and `matched` are REQUIRED — a rule step that cannot name what it
 * evaluated is not the audit record §2.10 asks for.
 */
export const ruleTraceStepSchema = z.strictObject({
  ...classificationTraceStepFields,
  kind: z.literal('rule'),
  ruleId: id,
  matched: z.array(matchedRuleSchema).min(1),
})
export type RuleTraceStep = z.infer<typeof ruleTraceStepSchema>

/**
 * A `split` step (spec §2.10, BR-5a): the bucket source the site/contract rule would
 * have applied and the source actually used. Both are REQUIRED — together they are
 * the only thing that can say whether the choice overrode the default (تجاوز).
 */
export const splitTraceStepSchema = z.strictObject({
  ...classificationTraceStepFields,
  kind: z.literal('split'),
  ruleId: z.string().optional(),
  defaultSource: midnightSplitSource,
  chosenSource: midnightSplitSource,
})
export type SplitTraceStep = z.infer<typeof splitTraceStepSchema>

/**
 * The remaining §2.10 kinds — `input`, `formula`, `authorisation`, `output`. They
 * carry no candidate or split metadata, and this strict member shape refuses it.
 */
export const otherTraceStepSchema = z.strictObject({
  ...classificationTraceStepFields,
  kind: z.enum(['input', 'formula', 'authorisation', 'output']),
  ruleId: z.string().optional(),
})
export type OtherTraceStep = z.infer<typeof otherTraceStepSchema>

export const classificationTraceStepSchema = z
  .discriminatedUnion('kind', [
    ruleTraceStepSchema,
    splitTraceStepSchema,
    otherTraceStepSchema,
  ])
  .superRefine((step, ctx) => {
    // A `rule` step's `matched` list is a decision: it names exactly one winner, and
    // its `ruleId` must be that winner, or the step contradicts itself.
    if (step.kind !== 'rule') return
    const winners = step.matched.filter((candidate) => candidate.won)
    if (winners.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'matched names exactly one winning candidate (spec §2.10)',
        path: ['matched'],
      })
      return
    }
    if (step.ruleId !== winners[0]?.rule_id) {
      ctx.addIssue({
        code: 'custom',
        message: 'ruleId must be the matched winner (spec §2.10)',
        path: ['ruleId'],
      })
    }
  })
export type ClassificationTraceStep = z.infer<typeof classificationTraceStepSchema>

/**
 * The default kind → layer mapping the frontend adapter (`app/src/api/traces.ts`,
 * P4-T12) starts from, following spec §2.10:
 *
 *   input → مدخل · rule → استهداف · formula/split/authorisation → قالب · output → ناتج
 *
 * Two refinements are the ADAPTER's, not this table's: a `rule` step whose
 * `matched` list has more than one rule yields a second استهداف/أولوية pair, and
 * a `split` step whose chosen source overrode the default renders as تجاوز —
 * both are per-STEP judgements a static kind map cannot make.
 */
export const CLASSIFICATION_TRACE_LAYER_BY_KIND: Record<ClassificationTraceStepKind, TraceStepLayer> =
  {
    input: 'مدخل',
    rule: 'استهداف',
    formula: 'قالب',
    split: 'قالب',
    authorisation: 'قالب',
    output: 'ناتج',
  } satisfies Record<ClassificationTraceStepKind, TraceStepLayer>
