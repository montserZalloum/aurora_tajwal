import { describe, expect, it } from 'vitest'
import * as classification from '../src/classification/index.js'

/**
 * Phase 4, P4-FIX-03 — the classification trace step's per-kind metadata.
 *
 * `spec.md` §2.10 already required a `rule` step to show `matched` candidates with
 * the `won` one marked, and a `split` step to distinguish the `default` source from
 * the `chosen` one (so an override renders تجاوز). T02's strict step carried neither.
 * FIX-03 makes the step a KIND-DISCRIMINATED union so the audit contract is enforced
 * by construction:
 *
 *   - a `rule` step REQUIRES `matched` (nonempty, exactly one winner, each candidate
 *     carrying `rule_id`/`scope`/`priority`/`because`/`won`) and a `ruleId` equal to
 *     that winner; `ruleSetVersion` stays optional as the trace contract has it;
 *   - a `split` step REQUIRES both `defaultSource` and `chosenSource`;
 *   - every other kind carries neither, and the strict member shape refuses them;
 *   - unknown fields, malformed entries and out-of-vocabulary sources stay refused.
 */

const t = (step: unknown) => classification.classificationTraceStepSchema.safeParse(step)

const WINNER = {
  rule_id: 'RULE-OT-PERSON',
  scope: 'person',
  priority: 20,
  because: 'scope=person(P1) > scope=site(JPMC)',
  won: true,
} as const

const LOSER = {
  rule_id: 'RULE-OT-SITE',
  scope: 'site',
  priority: 0,
  because: 'scope=site(JPMC)',
  won: false,
} as const

/** A `rule` step around one candidate, so a malformed/contradictory entry is the only failure. */
const ruleStep = (candidate: unknown, ruleId = 'RULE-OT-PERSON'): unknown => ({
  kind: 'rule',
  label: 'l',
  from: 'scope=system',
  ruleId,
  matched: [candidate],
})

describe('classification · trace step metadata (P4-FIX-03, spec §2.10)', () => {
  it('accepts a rule step whose matched list marks its winner', () => {
    const parsed = t({
      kind: 'rule',
      label: 'استهداف قاعدة الأوفرتايم',
      from: 'scope=person(P1) > scope=site(JPMC)',
      ruleId: 'RULE-OT-PERSON',
      ruleSetVersion: 4,
      matched: [WINNER, LOSER],
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts a single-candidate rule step', () => {
    expect(
      t({
        kind: 'rule',
        label: 'قاعدة الراحة',
        from: 'scope=system',
        ruleId: 'RULE-REST',
        matched: [
          { rule_id: 'RULE-REST', scope: 'system', priority: 0, because: 'scope=system', won: true },
        ],
      }).success,
      'one resolved rule is a matched list of one, not a missing field',
    ).toBe(true)
  })

  it('accepts a split step whose chosen source overrides the default', () => {
    expect(
      t({
        kind: 'split',
        label: 'الانقسام عند منتصف الليل',
        from: 'midnight_ph_decision#MPD-1',
        defaultSource: 'overtime_first',
        chosenSource: 'basic_first',
      }).success,
      'the override the adapter renders as تجاوز',
    ).toBe(true)
    expect(
      t({
        kind: 'split',
        label: 'الانقسام عند منتصف الليل',
        from: 'midnight_ph_decision#MPD-2',
        defaultSource: 'overtime_first',
        chosenSource: 'overtime_first',
      }).success,
      'a choice equal to the default is still a recorded choice',
    ).toBe(true)
  })

  it('accepts a non-rule, non-split kind carrying neither metadata', () => {
    expect(t({ kind: 'input', label: 'المدخل', from: 'attendance_record#ATR-1' }).success).toBe(true)
    expect(
      t({ kind: 'formula', label: 'الصيغة', from: 'spec §2.2', expr: 'basic = MIN(36000, 28800)' })
        .success,
    ).toBe(true)
  })

  it('requires a rule step to name its ruleId and its matched candidates', () => {
    const matched = [WINNER]
    expect(
      t({ kind: 'rule', label: 'l', from: 'scope=system', ruleId: 'RULE-OT-PERSON' }).success,
      'a rule step without matched is not the §2.10 audit record',
    ).toBe(false)
    expect(
      t({ kind: 'rule', label: 'l', from: 'scope=system', matched }).success,
      'a rule step without ruleId cannot say which rule won',
    ).toBe(false)
    expect(
      t({ kind: 'rule', label: 'l', from: 'scope=system', ruleId: 'RULE-OT-PERSON', matched: [] })
        .success,
      'matched must be nonempty',
    ).toBe(false)
  })

  it('requires a split step to carry both sources', () => {
    expect(
      t({ kind: 'split', label: 'l', from: 'x', chosenSource: 'basic_first' }).success,
      'a chosen source without the default cannot say whether the choice overrode it',
    ).toBe(false)
    expect(
      t({ kind: 'split', label: 'l', from: 'x', defaultSource: 'overtime_first' }).success,
      'a default without the chosen source cannot say what was applied',
    ).toBe(false)
    expect(
      t({ kind: 'split', label: 'l', from: 'x' }).success,
      'a split step with neither source is not a split',
    ).toBe(false)
  })

  it('rejects matched on a non-rule step', () => {
    expect(
      t({
        kind: 'split',
        label: 'l',
        from: 'x',
        defaultSource: 'overtime_first',
        chosenSource: 'basic_first',
        matched: [WINNER],
      }).success,
      'a split step is not a rule decision',
    ).toBe(false)
    expect(
      t({ kind: 'formula', label: 'l', from: 'x', matched: [WINNER] }).success,
      'a formula step has no candidates to match',
    ).toBe(false)
    expect(
      t({ kind: 'input', label: 'l', from: 'x', matched: [WINNER] }).success,
      'an input step has no candidates to match',
    ).toBe(false)
  })

  it('rejects defaultSource/chosenSource on a non-split step', () => {
    expect(
      t({
        kind: 'rule',
        label: 'l',
        from: 'scope=system',
        ruleId: 'RULE-OT-PERSON',
        matched: [WINNER],
        defaultSource: 'overtime_first',
        chosenSource: 'basic_first',
      }).success,
      'only a split step carries the midnight source pair',
    ).toBe(false)
    expect(
      t({
        kind: 'formula',
        label: 'l',
        from: 'x',
        defaultSource: 'overtime_first',
        chosenSource: 'basic_first',
      }).success,
      'a formula step is not a split',
    ).toBe(false)
    expect(
      t({
        kind: 'authorisation',
        label: 'l',
        from: 'x',
        defaultSource: 'overtime_first',
        chosenSource: 'basic_first',
      }).success,
      'an authorisation step is not a split',
    ).toBe(false)
  })

  it('rejects unknown fields on the step and on a matched entry (strict)', () => {
    expect(
      t({
        kind: 'rule',
        label: 'l',
        from: 'scope=system',
        ruleId: 'RULE-OT-PERSON',
        matched: [WINNER],
        unknownField: 1,
      }).success,
      'no sixth step field exists',
    ).toBe(false)
    expect(
      t({
        kind: 'rule',
        label: 'l',
        from: 'scope=system',
        ruleId: 'RULE-OT-PERSON',
        matched: [{ ...WINNER, kind: 'ot_rule' }],
      }).success,
      'kind belongs to the step, not to a matched entry',
    ).toBe(false)
  })

  it('rejects a malformed matched entry and a source outside the midnight vocabulary', () => {
    expect(
      t(ruleStep({ rule_id: 'R1', scope: 'galaxy', priority: 0, because: 'b', won: true })).success,
      'scope is the ResolvedRule vocabulary, not any string',
    ).toBe(false)
    expect(
      t(ruleStep({ rule_id: 'R1', scope: 'system', priority: 0, because: '', won: true })).success,
      'because is a non-empty chain',
    ).toBe(false)
    expect(
      t(ruleStep({ rule_id: 'R1', scope: 'system', priority: 0, because: 'b', won: 'yes' })).success,
      'won is a boolean, not a truthy string',
    ).toBe(false)
    expect(
      t({
        kind: 'split',
        label: 'l',
        from: 'x',
        defaultSource: 'overtime_first',
        chosenSource: 'holiday_first',
      }).success,
      'the split source vocabulary has exactly two members',
    ).toBe(false)
  })

  it('requires an integer priority on every matched candidate', () => {
    expect(
      t(ruleStep({ rule_id: 'R1', scope: 'system', because: 'b', won: true }, 'R1')).success,
      'priority is required on a matched candidate (P4-FIX-04)',
    ).toBe(false)
    expect(
      t(ruleStep({ rule_id: 'R1', scope: 'system', priority: 1.5, because: 'b', won: true }, 'R1'))
        .success,
      'priority is an integer, not a float',
    ).toBe(false)
    expect(
      t(ruleStep({ rule_id: 'R1', scope: 'system', priority: 0, because: 'b', won: true }, 'R1'))
        .success,
      'zero is a real priority (the default)',
    ).toBe(true)
  })

  it('rejects internally contradictory matched metadata', () => {
    expect(
      t(ruleStep({ ...WINNER, won: false })).success,
      'a candidate list with no winner is not a decision',
    ).toBe(false)
    expect(
      t({
        kind: 'rule',
        label: 'l',
        from: 'scope=system',
        ruleId: 'RULE-OT-PERSON',
        matched: [WINNER, { ...LOSER, won: true }],
      }).success,
      'two winners is an ambiguity, not a resolved step',
    ).toBe(false)
    expect(
      t(ruleStep(WINNER, 'RULE-OTHER')).success,
      'ruleId must be the matched winner',
    ).toBe(false)
  })
})
