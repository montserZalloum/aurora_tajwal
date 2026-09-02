import type { TraceStep, TraceStepLayer } from '../trace.js'

/**
 * The resolution trace as the API stores and returns it (PRD §4.5, spec §2.3).
 *
 * This is not logging. It is a first-class, queryable, retained structure: the
 * answer to "why this number?" has to survive the run that produced it, because the
 * question is usually asked a month later by someone holding a payslip.
 *
 * Every step carries `from` — the scope or source the value was inherited from.
 * A step that says what the value is without saying where it came from does not
 * answer the question anyone actually asks.
 */

export const TRACE_STEP_KINDS = [
  'input',
  'pay_model',
  'parameter',
  'formula',
  'rounding',
  'override',
] as const

export type TraceStepKind = (typeof TRACE_STEP_KINDS)[number]

export type ResolutionTraceStep = {
  kind: TraceStepKind
  label: string
  /** Where the value came from: `scope=site(JPMC)`, `contract 4412`, `template v2`. */
  from: string
  /** Money as a string, hours as seconds, counts as numbers — never a float amount. */
  value?: string
  unit?: string
  /** For `formula`: the expression as evaluated, e.g. `600 / 248 * (200 + 40 * 25/26)`. */
  expr?: string
  ruleId?: string
  ruleSetVersion?: number
  templateCode?: string
  templateVersion?: number
}

export type ResolutionTrace = {
  id: string
  subject: Record<string, unknown>
  producedValue: unknown
  steps: ResolutionTraceStep[]
  ruleSetId: string
  ruleSetVersion: number
  computedAt: string
}

/**
 * The prototype's `<WhyThisNumber>` renders the Arabic-layered `TraceStep`; the API
 * speaks the PRD's step kinds. One mapping, defined once here, so the two do not
 * drift into two vocabularies for the same six ideas.
 */
export const TRACE_LAYER_BY_KIND: Record<TraceStepKind, TraceStepLayer> = {
  input: 'مدخل',
  pay_model: 'قالب',
  parameter: 'استهداف',
  formula: 'أولوية',
  rounding: 'ناتج',
  override: 'تجاوز',
}

/** Renders an API trace into the shape `app/src/ui/Trace.tsx` already draws. */
export function toDisplayTrace(steps: readonly ResolutionTraceStep[]): TraceStep[] {
  return steps.map((step) => ({
    layer: TRACE_LAYER_BY_KIND[step.kind],
    label: step.label,
    detail: step.expr ?? step.from,
    // The display component takes a number; money keeps travelling as a string in
    // `value` and the client formats it. Only genuinely numeric quantities — counts,
    // hours, multipliers — are handed over as numbers here.
    value: step.unit === 'money' ? undefined : Number(step.value ?? Number.NaN) || undefined,
    unit: step.unit,
    ruleRef: step.ruleId,
  }))
}
