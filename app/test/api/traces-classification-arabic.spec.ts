import { describe, expect, it } from 'vitest'
import type { ClassificationTraceStep } from '@tajwal/contracts'
import { classificationTraceToDisplaySteps } from '../../src/api/traces'
import { formulaExprAr, hoursText, outputValueAr } from '../../src/api/classification-trace-text'

/**
 * T-1's «لماذا هذا الرقم؟» reads in Arabic and hours (owner request, 27 Sep 2026).
 *
 * The fixture is the trace the owner pasted from dev (يزن, RQM-B1-2026-07, a 12.5 h work
 * day on a 12 h roster), in the exact strings `api/src/operations/classification/
 * trace-builder.ts` writes. The negative cases pin the safety rule: seconds become hours
 * ONLY where the wire declares seconds; everything else keeps its raw text.
 */

const winner = (because = 'scope=system') => ({ rule_id: 'R1', scope: 'system' as const, priority: 0, because, won: true })

const OWNER_TRACE: ClassificationTraceStep[] = [
  {
    kind: 'input',
    label: 'input',
    from: 'attendance_record#AR1 pattern_day#PD1',
    value: '45000',
    unit: 's',
    expr: 'roster_day_kind=work roster_seconds=43200',
  },
  { kind: 'rule', label: 'classification_source', from: 'scope=system', ruleId: 'R1', matched: [winner()] },
  { kind: 'rule', label: 'ph_multiplier', from: 'scope=system', ruleId: 'R1', matched: [winner()], value: '1.50', unit: 'ratio' },
  {
    kind: 'formula',
    label: 'formula',
    from: 'spec §2.2',
    expr: 'basic = MIN(A=45000, R=43200) = 43200; overtime = MAX(A − R, 0) = 1800',
  },
  {
    kind: 'authorisation',
    label: 'authorisation',
    from: 'no cover (policy=required, note=no_authorisation)',
    value: '0',
    unit: 's',
    expr: 'policy=required; note=no_authorisation; authorised=0s; unauthorised=1800s',
  },
  {
    kind: 'output',
    label: 'output',
    from: 'day_classification#DC1',
    value: JSON.stringify({
      actual: { seconds: 45000, hours: '12.5' },
      basic: { seconds: 43200, hours: '12' },
      overtime: { seconds: 1800, hours: '0.5' },
      rest_day: { seconds: 0, hours: '0' },
      holiday: { seconds: 0, hours: '0' },
      ph_allowance: { seconds: 0, hours: '0' },
      qualifies_as_worked_day: true,
      standard_day_applied: false,
      classification_source: 'system',
      midnight_split_applied: false,
    }),
  },
]

describe('T-1 · the classification trace reads in Arabic and hours', () => {
  it('renders the owner’s pasted trace with Arabic labels, hours and scope names', () => {
    const [input, source, ph, formula, auth, output] = classificationTraceToDisplaySteps(OWNER_TRACE)

    expect(input).toMatchObject({ label: 'الساعات الفعلية والروستر', value: 12.5, unit: 'ساعة' })
    expect(input!.detail).toBe('يوم الروستر: عمل · مدة الروستر 12 ساعة')

    expect(source).toMatchObject({ label: 'مصدر التصنيف', detail: 'المستوى: نظام' })
    expect(ph).toMatchObject({ label: 'مضاعف العطل الرسمية', value: 1.5, unit: '×' })

    expect(formula!.label).toBe('طريقة الحساب')
    expect(formula!.detail).toBe(
      'أساسي = الأقل من (الفعلي 12.5 ساعة، الروستر 12 ساعة) = 12 ساعة · إضافي = ما زاد على الروستر = 0.5 ساعة',
    )

    expect(auth).toMatchObject({ label: 'اعتماد الإضافي (الساعات المعتمدة)', value: 0, unit: 'ساعة' })
    expect(auth!.detail).toBe('الاعتماد: مطلوب · لا يوجد اعتماد · معتمد 0 ساعة · غير معتمد 0.5 ساعة')

    expect(output!.label).toBe('النتيجة المحفوظة')
    expect(output!.detail).toBe('فعلي 12.5 ساعة · أساسي 12 ساعة · إضافي 0.5 ساعة · راحة 0 ساعة · عطلة 0 ساعة')
  })

  it('never converts a value whose unit is not declared seconds', () => {
    const [noUnit, otherUnit, ratio] = classificationTraceToDisplaySteps([
      { kind: 'authorisation', label: 'authorisation', from: 'x', value: '7200' },
      { kind: 'input', label: 'input', from: 'x', value: '7200', unit: 'min' },
      { kind: 'rule', label: 'ot_rule', from: 'scope=system', ruleId: 'R1', matched: [winner()], value: '3600', unit: 'ratio' },
    ])
    expect(noUnit).toMatchObject({ value: 7200, unit: undefined })
    expect(otherUnit).toMatchObject({ value: 7200, unit: 'min' })
    expect(ratio).toMatchObject({ value: 3600, unit: '×' })
  })

  it('never converts declared seconds that are not a whole number', () => {
    const [step] = classificationTraceToDisplaySteps([
      { kind: 'input', label: 'input', from: 'x', value: '12.5', unit: 's' },
    ])
    expect(step).toMatchObject({ value: 12.5, unit: 's' })
  })

  it('falls back to the raw text for any shape or code it does not know', () => {
    const steps = classificationTraceToDisplaySteps([
      { kind: 'input', label: 'input', from: 'x', expr: 'roster_day_kind=night roster_seconds=43200' },
      { kind: 'formula', label: 'formula', from: 'spec', expr: 'basic = MIN(A=45000, R=null) = 0; overtime = MAX(A − R, 0) = 0' },
      { kind: 'authorisation', label: 'authorisation', from: 'x', expr: 'policy=sometimes; note=none; authorised=0s; unauthorised=0s' },
      { kind: 'rule', label: 'future_kind', from: 'scope=galaxy', ruleId: 'R1', matched: [winner('scope=galaxy')] },
      { kind: 'output', label: 'output', from: 'day_classification#DC1', value: '{"actual":{"hours":"12.5"}}' },
    ])
    expect(steps.map((s) => s.detail)).toEqual([
      'roster_day_kind=night roster_seconds=43200',
      'basic = MIN(A=45000, R=null) = 0; overtime = MAX(A − R, 0) = 0',
      'policy=sometimes; note=none; authorised=0s; unauthorised=0s',
      'scope=galaxy',
      'day_classification#DC1',
    ])
    expect(steps[3]!.label).toBe('future_kind')
  })

  it('reads a person-over-site chain and the priority step', () => {
    const steps = classificationTraceToDisplaySteps([
      {
        kind: 'rule',
        label: 'ot_rule',
        from: 'scope=person(P1) > scope=site(S1)',
        ruleId: 'R1',
        matched: [
          { rule_id: 'R1', scope: 'person', priority: 0, because: 'scope=person(P1) > scope=site(S1)', won: true },
          { rule_id: 'R2', scope: 'site', priority: 5, because: 'scope=site(S1)', won: false },
        ],
      },
    ])
    expect(steps[0]!.detail).toBe('المستوى: شخص (P1) — تقدّمت على: موقع (S1)')
    expect(steps[1]!.detail).toBe('شخص (P1) — تقدّمت على: موقع (S1) (0) ✓ > موقع (S1) (5)')
  })

  it('marks hours two decimals cannot state exactly, instead of rounding silently', () => {
    expect(hoursText(1800)).toBe('0.5 ساعة')
    expect(hoursText(900)).toBe('0.25 ساعة')
    expect(hoursText(1200)).toBe('≈0.33 ساعة')
    expect(hoursText(0)).toBe('0 ساعة')
  })

  it('reads the other formula templates and never reads the output’s hours strings', () => {
    expect(formulaExprAr('rest_day = A = 28800')).toBe('يوم راحة: كل الساعات الفعلية ساعات راحة = 8 ساعة')
    expect(formulaExprAr('holiday = A = 28800; ph_allowance = R = 43200')).toBe(
      'عطلة رسمية: كل الساعات الفعلية ساعات عطلة = 8 ساعة · بدل العطلة = ساعات الروستر = 12 ساعة',
    )
    // The `hours` string disagrees with `seconds`: the reading follows seconds.
    const payload = (s: number, h: string) => ({ seconds: s, hours: h })
    expect(
      outputValueAr(JSON.stringify({
        actual: payload(3600, '99'), basic: payload(3600, '99'), overtime: payload(0, '99'),
        rest_day: payload(0, '99'), holiday: payload(0, '99'), ph_allowance: payload(0, '99'),
      })),
    ).toBe('فعلي 1 ساعة · أساسي 1 ساعة · إضافي 0 ساعة · راحة 0 ساعة · عطلة 0 ساعة')
  })
})

describe('T-1 · the classification trace shows no internal ids', () => {
  it('no display step carries a rule id', () => {
    const multi: ClassificationTraceStep = {
      kind: 'rule', label: 'ot_rule', from: 'scope=person(P1) > scope=site(S1)', ruleId: 'R1',
      matched: [
        { rule_id: 'R1', scope: 'person', priority: 0, because: 'scope=person(P1) > scope=site(S1)', won: true },
        { rule_id: 'R2', scope: 'site', priority: 5, because: 'scope=site(S1)', won: false },
      ],
    }
    const split: ClassificationTraceStep = {
      kind: 'split', label: 'split', from: 'midnight_ph_decision#M1', ruleId: 'R3',
      defaultSource: 'overtime_first', chosenSource: 'basic_first',
    }
    const steps = classificationTraceToDisplaySteps([...OWNER_TRACE, multi, split])
    expect(steps.filter((s) => s.ruleRef !== undefined)).toEqual([])
  })
})
