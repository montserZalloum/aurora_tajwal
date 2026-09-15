import {
  AmbiguousRuleResolution,
  ATTR_SCOPE_LEVEL,
  NoRuleResolves,
  SCOPE_NAME_BY_LEVEL,
  conditionsOf,
  type Condition,
  type RuleKind,
  type ScopeName,
  type TargetingSubject,
} from '@tajwal/contracts'
import type { ExplainableResolution, RuleMatchEvidence, RuleRow } from '../../kernel/rules/index.js'

/**
 * P4-T13 — the resolver LAW, in one place, shared by the classification-local snapshot
 * resolver and the new run-scoped cached live resolver.
 *
 * A rule row joined with the set and template context a resolution needs.
 */
export type Candidate = RuleRow & {
  ruleSetVersion: number
  templateCode: string
  templateVersion: number
  parameterSchema: Record<string, unknown>
}

/** The raw DB shape both candidate loaders (snapshot and live) select. */
export type CandidateRow = {
  id: string
  rule_set_id: string
  kind: RuleKind
  targeting: RuleRow['targeting']
  priority: number
  scope_level: RuleRow['scopeLevel']
  template_id: string
  parameters: Record<string, unknown>
  notes: string | null
  rule_set_version: number
  template_code: string
  template_version: number
  parameter_schema: Record<string, unknown>
}

/** Guardrail 1: the rule's parameters over its OWN template version's defaults. */
export function mergedParameters(winner: Candidate): Record<string, unknown> {
  const schema = winner.parameterSchema as {
    properties?: Record<string, { default?: unknown }>
  }
  const defaults = Object.fromEntries(
    Object.entries(schema.properties ?? {})
      .filter(
        ([, definition]) =>
          definition !== null && typeof definition === 'object' && 'default' in definition,
      )
      .map(([name, definition]) => [name, definition.default]),
  )
  return { ...defaults, ...winner.parameters }
}

/** The subject's attribute at a scope level — what actually matched, per subject. */
function subjectValueAt(scope: ScopeName, subject: TargetingSubject): string | undefined {
  switch (scope) {
    case 'client':
      return subject.client
    case 'commercial_contract':
      return subject.commercial_contract
    case 'site':
      return subject.site
    case 'department':
      return subject.department
    case 'period':
      return subject.date
    case 'person':
      return subject.person_id
    default:
      return undefined
  }
}

function renderValue(value: Condition['value']): string {
  if (Array.isArray(value)) return value.map(String).join(',')
  if (value !== null && typeof value === 'object') {
    const range = value as { from: string; to: string | null }
    return `${range.from}..${range.to ?? 'open'}`
  }
  return String(value)
}

/** The value the rule itself declares at its scope level (fallback when the subject has none). */
function ruleValueAt(rule: Candidate): string | undefined {
  const condition = conditionsOf(rule.targeting).find(
    (c) => ATTR_SCOPE_LEVEL[c.attr] === rule.scopeLevel,
  )
  return condition ? renderValue(condition.value) : undefined
}

/** One side of the `because` comparison: `scope=site(Maint)`. */
function scopeRef(rule: Candidate, subject: TargetingSubject): string {
  if (rule.scopeLevel === 0) return 'scope=system'
  const scope = SCOPE_NAME_BY_LEVEL[rule.scopeLevel]
  const value = subjectValueAt(scope, subject) ?? ruleValueAt(rule)
  return value === undefined ? `scope=${scope}` : `scope=${scope}(${value})`
}

/**
 * The pure resolution law (phase-0 spec §2.2, PRD §4.2), applied to a candidate list a
 * caller has already ordered (`scope_level DESC, priority DESC, rule_id ASC`):
 * zero candidates raise `NoRuleResolves`; a tie on the top two keys raises
 * `AmbiguousRuleResolution` naming both — there is NO rule-id tiebreak — and the winner's
 * merged parameters, `because`, matched-candidate evidence and step are returned unchanged.
 */
export function resolveFromCandidates(
  candidates: readonly Candidate[],
  kind: RuleKind,
  subject: TargetingSubject,
): ExplainableResolution {
  const winner = candidates[0]
  if (!winner) throw new NoRuleResolves({ kind, subject })

  const runnerUp = candidates[1]
  if (
    runnerUp &&
    runnerUp.scopeLevel === winner.scopeLevel &&
    runnerUp.priority === winner.priority
  ) {
    throw new AmbiguousRuleResolution({ kind, subject, rules: [winner.id, runnerUp.id] })
  }

  const from = runnerUp
    ? `${scopeRef(winner, subject)} > ${scopeRef(runnerUp, subject)}`
    : scopeRef(winner, subject)

  const matched: RuleMatchEvidence[] = candidates.map((candidate, index) => ({
    ruleId: candidate.id,
    scope: SCOPE_NAME_BY_LEVEL[candidate.scopeLevel],
    priority: candidate.priority,
    because: index === 0 ? from : scopeRef(candidate, subject),
    won: index === 0,
  }))

  return {
    rule: {
      id: winner.id,
      ruleSetId: winner.ruleSetId,
      kind: winner.kind,
      targeting: winner.targeting,
      priority: winner.priority,
      scopeLevel: winner.scopeLevel,
      templateId: winner.templateId,
      parameters: winner.parameters,
      notes: winner.notes,
    },
    parameters: mergedParameters(winner),
    step: {
      kind: winner.kind === 'pay_model' ? 'pay_model' : 'parameter',
      label: winner.kind,
      from,
      ruleId: winner.id,
      ruleSetVersion: winner.ruleSetVersion,
      templateCode: winner.templateCode,
      templateVersion: winner.templateVersion,
    },
    matched,
  }
}
