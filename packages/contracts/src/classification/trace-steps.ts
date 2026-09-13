import { z } from 'zod'
import type { TraceStepLayer } from '../trace.js'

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

export const classificationTraceStepSchema = z.strictObject({
  kind: classificationTraceStepKind,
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
  ruleId: z.string().optional(),
  ruleSetVersion: z.number().optional(),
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
