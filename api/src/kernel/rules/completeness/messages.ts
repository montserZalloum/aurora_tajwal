import {
  COMPLETENESS_PARAMETER_LABEL_AR,
  RULE_KIND_LABEL_AR,
  type RuleKind,
  type TargetingSubject,
} from '@tajwal/contracts'
import type { CompletenessRow } from '../index.js'
import type { Candidate } from './candidates.js'

/**
 * The report rows a human reads in Arabic (spec §2.4) and navigates from (third
 * meeting §4.3, the A-10 deep link): `/admin/rule-editor?set=<id>&rule=<id>&param=<name>`.
 */

/** `rule`/`param` are omitted when there is nothing to point at — a `gap` has no rule by definition. */
export function fixLink(setId: string, ruleId?: string, parameter?: string): string {
  const params = new URLSearchParams({ set: setId })
  if (ruleId) params.set('rule', ruleId)
  if (parameter) params.set('param', parameter)
  return `/admin/rule-editor?${params.toString()}`
}

/** `|matches| = 0` — nothing covers this cohort. Not a default, not a warning. */
export function gapRow(setId: string, kind: RuleKind, cohort: TargetingSubject): CompletenessRow {
  return {
    severity: 'error',
    code: 'gap',
    kind,
    cohort,
    rules: [],
    message_ar: `لا توجد قاعدة من نوع «${RULE_KIND_LABEL_AR[kind]}» تنطبق على هذه الفئة — لا يوجد رقم يُحسب لها إطلاقًا`,
    fix_link: fixLink(setId),
  }
}

/** The top two candidates tie on `(scope_level, priority)` — the SAME halt resolver.ts raises at run time, caught here first. */
export function ambiguousRow(
  setId: string,
  kind: RuleKind,
  cohort: TargetingSubject,
  winner: Candidate,
  runnerUp: Candidate,
): CompletenessRow {
  const rules = [winner.id, runnerUp.id].toSorted() as [string, string]
  return {
    severity: 'error',
    code: 'ambiguous',
    kind,
    cohort,
    rules,
    message_ar:
      `قاعدتان من نوع «${RULE_KIND_LABEL_AR[kind]}» متساويتان في النطاق والأولوية لهذه الفئة — ` +
      'لا يمكن الترجيح بينهما تلقائيًا',
    fix_link: fixLink(setId, rules[0]),
  }
}

/** A parameter of the winner's template with no value on the rule and no default on the template. */
export function missingDefaultRow(
  setId: string,
  kind: RuleKind,
  cohort: TargetingSubject,
  winner: Candidate,
  parameter: string,
): CompletenessRow {
  return {
    severity: 'error',
    code: 'missing_default',
    kind,
    cohort,
    rules: [winner.id],
    parameter,
    message_ar:
      `المعامل «${COMPLETENESS_PARAMETER_LABEL_AR[parameter as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR] ?? 'المعامل'}» ` +
      `في القاعدة الفائزة لنوع «${RULE_KIND_LABEL_AR[kind]}» بلا قيمة وبلا قيمة افتراضية`,
    fix_link: fixLink(setId, winner.id, parameter),
  }
}
