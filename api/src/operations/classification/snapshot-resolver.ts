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
import type pg from 'pg'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'
import { createTargetingCompiler } from '../../kernel/rules/index.js'
import type {
  ExplainableResolution,
  ExplainableResolver,
  RuleMatchEvidence,
  RuleRow,
} from '../../kernel/rules/index.js'

/**
 * P4-T09 — a classification-local SNAPSHOT resolver (spec §2.9: payroll re-runs
 * classification inside its own transaction with `rule_snapshot_id`; ad-2 recomputation
 * resolves May's rules in 2027).
 *
 * WHY IT IS NOT `createPgResolver`. Phase 0's resolver loads candidates from the rule set
 * that is ACTIVE ON THE DATE for the subject's legal entity (`resolver.ts`): correct for a
 * live classification, wrong for a historical recomputation, where the authoritative set is
 * the snapshot the payroll run recorded, not whichever system set is active now. This file
 * therefore loads candidates from ONE explicit `rule_set_id`, and it validates nothing
 * about status/dates itself — the runner validates the snapshot before calling it.
 *
 * IT PRESERVES EVERY RESOLVER LAW (phase-0 spec §2.2, PRD §4.2), because a snapshot that
 * resolved differently would be a second engine:
 *
 *   - targeting matching: `compiler.matches` over the same closed attribute vector;
 *   - ordering: `scope_level DESC, priority DESC, rule_id ASC`;
 *   - NO rule-id tiebreak: a tie on the top two keys raises `AmbiguousRuleResolution`
 *     naming both, exactly as the live resolver does;
 *   - zero candidates raises `NoRuleResolves`;
 *   - the winner's parameters are merged over its OWN template version's defaults;
 *   - the returned `matched` evidence is the same deterministic candidate list with
 *     exactly one `won`, and the step carries the set's version.
 *
 * The row intentionally does NOT enforce `le.code`/`status`/`effective_*`: the caller
 * (`buildClassificationRunner`'s `runInTransaction`) holds the ambient transaction and has
 * already resolved and validated the snapshot id against the caller's legal entity.
 */

/** A rule row joined with the set and template context a resolution needs. */
type Candidate = RuleRow & {
  ruleSetVersion: number
  templateCode: string
  templateVersion: number
  parameterSchema: Record<string, unknown>
}

type CandidateRow = {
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

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when there is one (tx.ts), the app pool otherwise. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/** Candidates for `(kind)` in ONE explicit rule set, in resolver order. */
async function loadSnapshotCandidates(ruleSetId: string, kind: RuleKind): Promise<Candidate[]> {
  const { rows } = await queryable().query<CandidateRow>(
    `SELECT r.id, r.rule_set_id, r.kind, r.targeting, r.priority, r.scope_level,
            r.template_id, r.parameters, r.notes,
            s.version          AS rule_set_version,
            t.code             AS template_code,
            t.template_version AS template_version,
            t.parameter_schema AS parameter_schema
       FROM rule r
       JOIN rule_set s     ON s.id = r.rule_set_id
       JOIN rule_template t ON t.id = r.template_id
      WHERE r.rule_set_id = $1
        AND r.kind = $2
        AND r.archived_at IS NULL
      ORDER BY r.scope_level DESC, r.priority DESC, r.id ASC`,
    [ruleSetId, kind],
  )
  return rows.map((row) => ({
    id: row.id,
    ruleSetId: row.rule_set_id,
    kind: row.kind,
    targeting: row.targeting,
    priority: row.priority,
    scopeLevel: row.scope_level,
    templateId: row.template_id,
    parameters: row.parameters ?? {},
    notes: row.notes ?? undefined,
    ruleSetVersion: row.rule_set_version,
    templateCode: row.template_code,
    templateVersion: row.template_version,
    parameterSchema: row.parameter_schema ?? {},
  }))
}

/** Guardrail 1: the rule's parameters over its OWN template version's defaults. */
function mergedParameters(winner: Candidate): Record<string, unknown> {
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
 * A resolver bound to ONE rule set. It returns the phase-0 `ExplainableResolution`
 * shape unchanged, so the classification passes, the trace builder and the multi-kind
 * evidence mapper cannot tell a snapshot resolution from a live one.
 */
export function createSnapshotResolver(ruleSetId: string): ExplainableResolver {
  if (typeof ruleSetId !== 'string' || ruleSetId.length === 0) {
    throw new Error('snapshot-resolver: a nonempty rule_set_id is required')
  }
  const compiler = createTargetingCompiler()

  return {
    async resolve(
      kind: RuleKind,
      subject: TargetingSubject,
      _date: string,
    ): Promise<ExplainableResolution> {
      const candidates = (await loadSnapshotCandidates(ruleSetId, kind)).filter((rule) =>
        compiler.matches(rule.targeting, subject),
      )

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
    },
  }
}
