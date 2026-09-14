import {
  CLASSIFICATION_TRACE_LAYER_BY_KIND,
  type ClassificationTraceStep,
  type TraceStep,
} from '@tajwal/contracts'

/**
 * The frontend trace adapter for classification (phase-4 spec §2.10, §5).
 *
 * The API speaks the PRD's step kinds; the existing `<WhyThisNumber>` / `TraceStep`
 * renderer draws the Arabic-layered `TraceStep` shape. This maps one onto the other,
 * starting from the landed `CLASSIFICATION_TRACE_LAYER_BY_KIND` table and adding the
 * two per-step refinements a static kind map cannot make:
 *
 *   - a `rule` step matching more than one rule yields a second استهداف/أولوية pair;
 *   - a `split` step whose chosen source OVERRODE the default renders as تجاوز.
 *
 * LANDED AS A THROWING SEAM by P4-FIX-02 so P4-T03's `traces-classification.spec.ts`
 * is red because the mapping is missing, never because the module does not resolve
 * (ORCHESTRATION §2.4/§2.5 A). P4-T12 replaced the body; the signature is the test
 * API and did not change when it did.
 *
 * Pure and total: no I/O, no throwing on well-formed contracts input, no JOD (the
 * classification module is money-free — spec §2.6). `value` is seconds/counts as a
 * string on the wire and is handed to the renderer as a number the same way the
 * phase-0 `toDisplayTrace` (`packages/contracts/src/rules/trace.ts`) hands its own
 * numeric quantities over; a malformed string is dropped rather than rendered NaN.
 */

/** A wire `value` string → the renderer's number, or undefined. Zero is preserved (INV-7). */
function numericValue(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  return Number.isNaN(parsed) ? undefined : parsed
}

function baseStep(step: ClassificationTraceStep): TraceStep {
  return {
    layer: CLASSIFICATION_TRACE_LAYER_BY_KIND[step.kind],
    label: step.label,
    detail: step.from,
    value: numericValue(step.value),
    unit: step.unit,
    ruleRef: step.ruleId,
  }
}

/**
 * A `rule` step is the only kind whose `matched` list can demand a second display step:
 * with more than one candidate the audit question is not only WHAT was targeted but HOW
 * the priority order settled it. One step (`استهداف`) carries the source chain; the
 * second (`أولوية`) names every candidate with its declared priority and the winner.
 */
function ruleStepToDisplay(step: Extract<ClassificationTraceStep, { kind: 'rule' }>): TraceStep[] {
  const targeted: TraceStep = {
    layer: 'استهداف',
    label: step.label,
    detail: step.from,
    value: numericValue(step.value),
    unit: step.unit,
    ruleRef: step.ruleId,
  }
  if (step.matched.length <= 1) return [targeted]
  const winner = step.matched.find((candidate) => candidate.won) ?? step.matched[0]
  return [
    targeted,
    {
      layer: 'أولوية',
      label: 'أولوية المطابقة',
      detail: step.matched
        .map((candidate) => `${candidate.because} (${candidate.priority})${candidate.won ? ' ✓' : ''}`)
        .join(' > '),
      ruleRef: winner?.rule_id ?? step.ruleId,
    },
  ]
}

/**
 * A `split` step renders as تجاوز only when the chosen bucket source differs from the
 * source the site/contract rule would have applied; otherwise the default held and it
 * is an ordinary قالب step. Both halves are preserved in the detail either way.
 */
function splitStepToDisplay(step: Extract<ClassificationTraceStep, { kind: 'split' }>): TraceStep {
  return {
    layer: step.chosenSource !== step.defaultSource ? 'تجاوز' : 'قالب',
    label: step.label,
    detail: `${step.from} · ${step.defaultSource} → ${step.chosenSource}`,
    value: numericValue(step.value),
    unit: step.unit,
    ruleRef: step.ruleId,
  }
}

export function classificationTraceToDisplaySteps(
  steps: readonly ClassificationTraceStep[],
): TraceStep[] {
  return steps.flatMap((step): TraceStep[] => {
    if (step.kind === 'rule') return ruleStepToDisplay(step)
    if (step.kind === 'split') return [splitStepToDisplay(step)]
    return [
      {
        ...baseStep(step),
        // `formula` explains itself with its expression; every other kind with its source.
        detail: step.expr ?? step.from,
      },
    ]
  })
}
