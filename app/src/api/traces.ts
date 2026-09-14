import type { ClassificationTraceStep, TraceStep } from '@tajwal/contracts'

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
 * (ORCHESTRATION §2.4/§2.5 A). P4-T12 replaces the body; the signature is the test
 * API and does not change when it does.
 */
export function classificationTraceToDisplaySteps(
  _steps: readonly ClassificationTraceStep[],
): TraceStep[] {
  throw new Error(
    'classificationTraceToDisplaySteps is not implemented yet — P4-T12 owes it',
  )
}
