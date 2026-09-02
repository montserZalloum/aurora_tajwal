import { SCOPE_LEVELS, type RuleKind, type ScopeLevel, type Targeting, type TargetingSubject } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'

/**
 * Shared plumbing for the completeness check (spec §2.4): loading a draft's rules,
 * ranking them the SAME way resolver.ts does, merging a winner's parameters over its
 * template's defaults, and — for the checks that are properties of a WINNING RULE
 * rather than of any one cohort (BR-3's two denominator checks, the leave-tier
 * checks) — grouping cohorts by the rule that won for them.
 */

export type ParameterSchema = {
  properties?: Record<string, { default?: unknown } | null | undefined>
}

export type Candidate = {
  id: string
  kind: RuleKind
  targeting: Targeting
  priority: number
  scopeLevel: ScopeLevel
  templateId: string
  parameters: Record<string, unknown>
  parameterSchema: ParameterSchema
}

/** One cohort's clean resolution for a kind: no gap, no ambiguity. */
export type Resolution = { cohort: TargetingSubject; winner: Candidate }

type RuleCandidateRow = {
  id: string
  kind: RuleKind
  targeting: Targeting
  priority: number
  scope_level: ScopeLevel
  template_id: string
  parameters: Record<string, unknown>
  parameter_schema: ParameterSchema
}

/**
 * Every non-archived rule of a DRAFT rule set, grouped by kind. Deliberately not
 * resolver.ts's `loadCandidates()`: that function only ever looks at the rule set
 * ACTIVE for a legal entity (spec §2.2), and the whole point of the completeness
 * check is to prove a draft complete BEFORE it can become that set (guardrail 3).
 */
export async function loadCandidatesByKind(tx: Tx, ruleSetId: string): Promise<Map<RuleKind, Candidate[]>> {
  const { rows } = await tx.query<RuleCandidateRow>(
    `SELECT r.id, r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters,
            t.parameter_schema
       FROM rule r
       JOIN rule_template t ON t.id = r.template_id
      WHERE r.rule_set_id = $1 AND r.archived_at IS NULL`,
    [ruleSetId],
  )
  const byKind = new Map<RuleKind, Candidate[]>()
  for (const row of rows) {
    const candidate: Candidate = {
      id: row.id,
      kind: row.kind,
      targeting: row.targeting,
      priority: row.priority,
      scopeLevel: row.scope_level,
      templateId: row.template_id,
      parameters: row.parameters ?? {},
      parameterSchema: row.parameter_schema ?? {},
    }
    const list = byKind.get(row.kind)
    if (list) list.push(candidate)
    else byKind.set(row.kind, [candidate])
  }
  return byKind
}

/**
 * `(scope_level DESC, priority DESC, id ASC)` — the exact order resolver.ts's SQL
 * loads candidates in (resolver.ts, `loadCandidates()`). The `id ASC` term is a
 * stable LISTING order only, never a tiebreak: two candidates tying on the first two
 * keys are a halt (PRD §4.2 v1.1), not a winner picked by id.
 */
export function rankCandidates(candidates: readonly Candidate[]): Candidate[] {
  return candidates.toSorted((a, b) => {
    if (a.scopeLevel !== b.scopeLevel) return b.scopeLevel - a.scopeLevel
    if (a.priority !== b.priority) return b.priority - a.priority
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

function hasDefault(definition: unknown): definition is { default: unknown } {
  return definition !== null && typeof definition === 'object' && 'default' in definition
}

/**
 * Guardrail 1: the rule's OWN parameters over its template version's defaults — the
 * same merge resolver.ts's (private) `mergedParameters()` performs. Reimplemented
 * here rather than imported: resolver.ts is landed by another lane and not exported
 * from its module.
 */
export function mergedParameters(
  parameters: Record<string, unknown>,
  schema: ParameterSchema,
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  for (const [name, definition] of Object.entries(schema.properties ?? {})) {
    if (hasDefault(definition)) defaults[name] = definition.default
  }
  return { ...defaults, ...parameters }
}

/** Every parameter of the winner's template with no default AND no value on the rule itself (spec §2.4). */
export function missingDefaultParams(candidate: Candidate): string[] {
  const properties = candidate.parameterSchema.properties ?? {}
  const missing: string[] = []
  for (const [name, definition] of Object.entries(properties)) {
    const ruleSetsItExplicitly = Object.prototype.hasOwnProperty.call(candidate.parameters, name)
    if (!hasDefault(definition) && !ruleSetsItExplicitly) missing.push(name)
  }
  return missing
}

/**
 * Cohorts a winning rule was resolved for, grouped by the rule. Used by the checks
 * that are a property of the RULE's parameters (BR-3's two denominator checks, the
 * leave-tier checks) rather than of any individual cohort: a misconfigured
 * system-wide rule read by hundreds of cohorts is one fix, not hundreds of
 * identical rows (unlike `gap`/`ambiguous`/`missing_default`, which are genuinely
 * per-cohort and are reported that way — spec §2.4's "every cohort at that site").
 */
export function groupByWinningRule(
  resolutions: readonly Resolution[],
): Map<string, { rule: Candidate; cohorts: TargetingSubject[] }> {
  const byRule = new Map<string, { rule: Candidate; cohorts: TargetingSubject[] }>()
  for (const { cohort, winner } of resolutions) {
    const entry = byRule.get(winner.id)
    if (entry) entry.cohorts.push(cohort)
    else byRule.set(winner.id, { rule: winner, cohorts: [cohort] })
  }
  return byRule
}

/**
 * The cohort vector truncated to what the winning rule's OWN scope actually
 * discriminates on. A system-scoped rule's finding is about EVERYONE it resolves
 * for — attaching one arbitrary matching person's full vector (their site, their
 * department, their person_id) to the row would misrepresent a company-wide
 * misconfiguration as one person's problem, which is exactly backwards from third
 * meeting §5.3's complaint about the previous vendor's check. Attributes below the
 * rule's own scope level (the "descriptive" ones — tags, job_title, grade,
 * nationality, contract_type, attendance_type — plus `date`, which is the check's
 * period, not a discriminator) are kept from the representative cohort regardless,
 * since the rule does not vary on them either way.
 */
export function scopeTruncatedCohort(
  cohort: TargetingSubject,
  scopeLevel: ScopeLevel,
): Partial<TargetingSubject> {
  const view: Partial<TargetingSubject> = {
    legal_entity: cohort.legal_entity,
    tags: cohort.tags,
    attendance_type: cohort.attendance_type,
    job_title: cohort.job_title,
    grade: cohort.grade,
    nationality: cohort.nationality,
    contract_type: cohort.contract_type,
    date: cohort.date,
  }
  if (scopeLevel >= SCOPE_LEVELS.client) view.client = cohort.client
  if (scopeLevel >= SCOPE_LEVELS.commercial_contract) view.commercial_contract = cohort.commercial_contract
  if (scopeLevel >= SCOPE_LEVELS.site) view.site = cohort.site
  if (scopeLevel >= SCOPE_LEVELS.department) view.department = cohort.department
  if (scopeLevel >= SCOPE_LEVELS.person) view.person_id = cohort.person_id
  return view
}
