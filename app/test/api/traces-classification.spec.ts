import { describe, expect, it } from 'vitest'
import type { ClassificationTraceStep, TraceStepLayer } from '@tajwal/contracts'
import { classificationTraceToDisplaySteps } from '../../src/api/traces'

/**
 * Phase-4, `app/test/api/traces-classification.spec.ts` (P4-T12's red spec):
 * the classification step kinds map onto the display `TraceStep.layer` vocabulary,
 * including FIX-03's newly-expressible refinements.
 *
 *   > the frontend adapter maps every kind onto a `TraceStep.layer` (gate.md §2, `trace-shape`
 *   > row; spec §2.10): `rule → استهداف/أولوية` (two steps when `matched` has more than one
 *   > rule); a `split` whose chosen source overrode the default → تجاوز.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `classificationTraceToDisplaySteps` is a P4-FIX-02 throwing
 *   seam (`… is not implemented yet — P4-T12 owes it`). This spec NEVER catches or expects that
 *   throw; it calls the adapter and asserts the FUTURE mapping.
 * - **Reaches the writer.** P4-T12's adapter; the inputs are FIX-03's kind-discriminated steps
 *   (`rule` with `matched` + agreeing `ruleId`; `split` with `defaultSource`/`chosenSource`).
 * - **Golden not from the SUT.** `CLASSIFICATION_TRACE_LAYER_BY_KIND` (contracts) and spec
 *   §2.10's two refinements.
 * - **Negative control is reachable.** One split overrides the default (تجاوز) and another does
 *   NOT (قالب), so an adapter that always (or never) emitted تجاوز fails one.
 * - **Pins sourced.** spec §2.10, §5; `trace-steps.ts`'s kind→layer table and refinements.
 * - **Tenancy probe: N/A.** Pure adapter.
 */

const RULE_ONE_WINNER = {
  rule_id: 'RULE-OT-1',
  scope: 'system' as const,
  priority: 0,
  because: 'scope=system',
  won: true,
}

const RULE_LOSER = {
  rule_id: 'RULE-OT-2',
  scope: 'site' as const,
  priority: 10,
  because: 'scope=site(JPMC)',
  won: false,
}

const BASE_STEPS: ClassificationTraceStep[] = [
  { kind: 'input', label: 'المدخل', from: 'attendance_record#ATR-1', value: '36000', unit: 's' },
  {
    kind: 'rule',
    label: 'استهداف القاعدة',
    from: 'scope=system',
    ruleId: 'RULE-OT-1',
    matched: [RULE_ONE_WINNER],
  },
  { kind: 'formula', label: 'الصيغة', from: 'spec §2.2', expr: 'basic = MIN(36000, 28800)' },
  {
    kind: 'split',
    label: 'الانقسام',
    from: 'midnight_ph_decision#MPD-1',
    defaultSource: 'overtime_first',
    chosenSource: 'overtime_first',
  },
  {
    kind: 'authorisation',
    label: 'التفويض',
    from: 'overtime_authorization#AUTH-1',
    value: '7200',
  },
  { kind: 'output', label: 'الناتج', from: 'day_classification#DC-1', value: '36000', unit: 's' },
]

describe('P4 · the classification trace adapter maps every step kind onto a display layer', () => {
  it('maps the six spec §2.10 kinds onto مدخل / استهداف / قالب / ناتج in order', () => {
    // RED HERE: P4-T12's adapter throws its not-implemented error.
    const display = classificationTraceToDisplaySteps(BASE_STEPS)

    expect(display.map((step) => step.layer)).toEqual<TraceStepLayer[]>([
      'مدخل',
      'استهداف',
      'قالب',
      'قالب',
      'قالب',
      'ناتج',
    ])
    display.forEach((step, index) => {
      expect(step.label, `step ${index} carries a label`).toBeTruthy()
    })
  })

  it('emits a second استهداف/أولوية pair when a rule step matched more than one candidate', () => {
    const ruleStep: ClassificationTraceStep = {
      kind: 'rule',
      label: 'قاعدتان متطابقتان',
      from: 'scope=person(P1) > scope=site(JPMC)',
      ruleId: 'RULE-OT-1',
      matched: [RULE_ONE_WINNER, RULE_LOSER],
    }
    const display = classificationTraceToDisplaySteps([ruleStep])
    expect(display.map((step) => step.layer)).toEqual(['استهداف', 'أولوية'])
  })

  it('renders a split as تجاوز only when the chosen source overrode the default', () => {
    const override: ClassificationTraceStep = {
      kind: 'split',
      label: 'الانقسام',
      from: 'midnight_ph_decision#MPD-1',
      defaultSource: 'overtime_first',
      chosenSource: 'basic_first',
    }
    const kept: ClassificationTraceStep = {
      kind: 'split',
      label: 'الانقسام',
      from: 'midnight_ph_decision#MPD-2',
      defaultSource: 'overtime_first',
      chosenSource: 'overtime_first',
    }
    expect(classificationTraceToDisplaySteps([override]).map((s) => s.layer)).toEqual(['تجاوز'])
    expect(classificationTraceToDisplaySteps([kept]).map((s) => s.layer)).toEqual(['قالب'])
  })
})
