import {
  CLASSIFICATION_TRACE_LAYER_BY_KIND,
  TRACE_LAYER_BY_KIND,
  type ClassificationTraceStep,
  type ResolutionTraceStep,
  type TraceStep,
} from '@tajwal/contracts'
import {
  authorisationExprAr,
  formulaExprAr,
  inputExprAr,
  outputValueAr,
  scopeChainAr,
  splitExprAr,
  splitSourcesAr,
  stepLabelAr,
  wholeSeconds,
} from './classification-trace-text'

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

/**
 * A step's quantity for display. Converted ONLY on the step's own declared unit:
 * `'s'` with whole seconds → hours («ساعة»); `'ratio'` → «×». Any other unit, or a
 * value that is not what its unit claims, is shown exactly as the wire sent it.
 */
function displayQuantity(value: string | undefined, unit: string | undefined): Pick<TraceStep, 'value' | 'unit'> {
  if (unit === 's') {
    const seconds = wholeSeconds(value)
    if (seconds !== null) return { value: seconds / 3600, unit: 'ساعة' }
  }
  if (unit === 'ratio' && value !== undefined && /^\d+(\.\d+)?$/.test(value)) {
    return { value: Number(value), unit: '×' }
  }
  return { value: numericValue(value), unit }
}

function baseStep(step: ClassificationTraceStep): TraceStep {
  return {
    layer: CLASSIFICATION_TRACE_LAYER_BY_KIND[step.kind],
    label: stepLabelAr(step.label),
    detail: step.from,
    ...displayQuantity(step.value, step.unit),
  }
}

/**
 * The Arabic detail of an `input`/`formula`/`authorisation`/`output` step; each reader
 * is strict and returns null on any shape it does not know, which falls back to the
 * raw `expr ?? from` exactly as before.
 */
function otherStepDetail(step: ClassificationTraceStep): string | undefined {
  const raw = step.expr ?? step.from
  const readable =
    step.kind === 'input' && step.expr !== undefined ? inputExprAr(step.expr)
    : step.kind === 'formula' && step.expr !== undefined ? formulaExprAr(step.expr)
    : step.kind === 'authorisation' && step.expr !== undefined ? authorisationExprAr(step.expr)
    : step.kind === 'output' ? outputValueAr(step.value)
    : null
  return readable ?? raw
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
    label: stepLabelAr(step.label),
    detail: scopeChainAr(step.from) ?? step.from,
    ...displayQuantity(step.value, step.unit),
  }
  if (step.matched.length <= 1) return [targeted]
  return [
    targeted,
    {
      layer: 'أولوية',
      label: 'أولوية المطابقة',
      detail: step.matched
        .map((candidate) => {
          const because = scopeChainAr(candidate.because)?.replace(/^المستوى: /, '') ?? candidate.because
          return `${because} (${candidate.priority})${candidate.won ? ' ✓' : ''}`
        })
        .join(' > '),
    },
  ]
}

/**
 * A `split` step renders as تجاوز only when the chosen bucket source differs from the
 * source the site/contract rule would have applied; otherwise the default held and it
 * is an ordinary قالب step. Both halves are preserved in the detail either way.
 */
function splitStepToDisplay(step: Extract<ClassificationTraceStep, { kind: 'split' }>): TraceStep {
  const sources = splitSourcesAr(step.defaultSource, step.chosenSource)
  const buckets = step.expr === undefined ? null : splitExprAr(step.expr)
  return {
    layer: step.chosenSource !== step.defaultSource ? 'تجاوز' : 'قالب',
    label: stepLabelAr(step.label),
    detail:
      sources === null
        ? `${step.from} · ${step.defaultSource} → ${step.chosenSource}`
        : buckets === null ? sources : `${sources} · ${buckets}`,
    ...displayQuantity(step.value, step.unit),
  }
}

/**
 * The classification trace steps → the Arabic-layered `TraceStep` `<WhyThisNumber>`
 * draws, with the builder's English labels, seconds and codes read into Arabic and
 * hours (`./classification-trace-text.ts`; every reading falls back to the raw text).
 * No step carries a `ruleRef`: the rule's internal id means nothing to the operator —
 * its Arabic kind name already says which rule it is (owner, 27 Sep 2026).
 */
export function classificationTraceToDisplaySteps(
  steps: readonly ClassificationTraceStep[],
): TraceStep[] {
  return steps.flatMap((step): TraceStep[] => {
    if (step.kind === 'rule') return ruleStepToDisplay(step)
    if (step.kind === 'split') return [splitStepToDisplay(step)]
    return [{ ...baseStep(step), detail: otherStepDetail(step) }]
  })
}

// ── the payroll trace adapter (P-4/E-10, phase-5 spec §5) ───────────────────

/**
 * The money units a payroll trace step can carry. A step's `value` is a decimal
 * STRING at the wire scale (INV-5); it is DROPPED rather than `Number()`ed so the
 * amount never becomes a float on its way to the renderer. Counts and hours keep
 * their numeric display.
 */
const MONEY_UNITS = new Set(['JOD', 'money'])

/** A wire `value` string → the renderer's number, or undefined. Zero is preserved (INV-7). */
function numericQuantity(value: string | undefined, unit: string | undefined): number | undefined {
  if (value === undefined || MONEY_UNITS.has(unit ?? '')) return undefined
  const parsed = Number(value)
  return Number.isNaN(parsed) ? undefined : parsed
}

/**
 * The payroll resolution-trace steps (`packages/contracts/src/rules/trace.ts`) →
 * the Arabic-layered `TraceStep` the shared `<WhyThisNumber>` renders. The layer
 * table is the contract's own `TRACE_LAYER_BY_KIND` (`input` → مدخل, `pay_model` →
 * قالب, `parameter` → استهداف, `formula` → أولوية, `rounding` → ناتج, `override` →
 * تجاوز), so the vocabulary cannot drift into a second one.
 *
 * Pure and total: no I/O, no throwing on a well-formed contract step. A `formula`
 * explains itself with its expression, every other kind with its `from`; a money
 * `value` is never parsed (INV-5) — only genuinely numeric quantities (counts,
 * hours, multipliers) reach the renderer as numbers.
 */
export function payrollTraceToDisplaySteps(steps: readonly ResolutionTraceStep[]): TraceStep[] {
  return steps.map((step) => ({
    layer: TRACE_LAYER_BY_KIND[step.kind],
    label: step.label,
    detail: step.expr ?? step.from,
    value: numericQuantity(step.value, step.unit),
    unit: step.unit,
  }))
}
