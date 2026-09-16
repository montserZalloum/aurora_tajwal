import {
  AmbiguousRuleResolution,
  ATTR_SCOPE_LEVEL,
  NoRuleResolves,
  SCOPE_LEVELS,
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
import type {
  ExplainableResolution,
  ExplainableResolver,
  RuleMatchEvidence,
  RuleRow,
  TargetingCompiler,
} from './index.js'

/**
 * The resolver (PRD §4.2, spec §2.2), verbatim in behaviour:
 *
 *   set   := the rule set ACTIVE on `date` for subject.legal_entity (decision time)
 *   cands := rules of `kind` in that set whose targeting matches the subject
 *   order by (scope_level DESC, priority DESC)
 *   |cands| = 0                         -> NoRuleResolves
 *   cands[0] ties cands[1] on both keys -> AmbiguousRuleResolution naming BOTH
 *
 * There is NO rule_id tiebreak. Ever. A tie-break that picks a winner produces a
 * number that is stable, plausible and arbitrary — worse than a failure, because
 * nobody investigates a number that looks fine (PRD §4.2 v1.1 correction). The
 * `id ASC` in the ORDER BY below is not a tiebreak: ties HALT before any selection,
 * so it decides nothing but the listing order of the candidates — and listing order
 * has to be explicit, because determinism is the property the whole engine is for.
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

/**
 * Candidates for `(kind, subject, date)`: every rule of the kind in a system rule set
 * that GOVERNS `date` for the subject's legal entity — effective window half-open
 * `[effective_from, effective_to)` like every dated table in the schema, with
 * `status IN ('active', 'superseded')`.
 *
 * The window is the law, the status is the lifecycle (PD-351, PRD AD-2; phase-0 spec
 * §1.2). «ACTIVE on `date`» means the date falls inside the set's window, not that the
 * set's status is the word `active`: a `superseded` set is the immutable evidence of
 * what governed the window it closed at, and a record dated inside that window must
 * still resolve it (INV-15 freezes its rules for exactly this reason). A date before
 * the FIRST activated set's `effective_from` resolves nothing — the truthful answer.
 * Only the SYSTEM set resolves. A `site_profile` is a configuration template, not a
 * live rule set: spec §1.4 applies one by COPYING its rules into the successor draft
 * of the system set, which then goes through the normal fork -> dry run -> activate
 * path. A profile that resolved directly would let a site's template silently
 * override the system set, with nothing in the trace to say a profile was involved.
 */
async function loadCandidates(
  kind: RuleKind,
  subject: TargetingSubject,
  date: string,
): Promise<Candidate[]> {
  const { rows } = await queryable().query<CandidateRow>(
    `SELECT r.id, r.rule_set_id, r.kind, r.targeting, r.priority, r.scope_level,
            r.template_id, r.parameters, r.notes,
            s.version          AS rule_set_version,
            t.code             AS template_code,
            t.template_version AS template_version,
            t.parameter_schema AS parameter_schema
       FROM rule r
       JOIN rule_set s      ON s.id = r.rule_set_id
       JOIN legal_entity le ON le.id = s.legal_entity_id
       JOIN rule_template t ON t.id = r.template_id
      WHERE le.code = $1
        AND s.kind = 'system'
        AND s.status IN ('active', 'superseded')
        AND s.effective_from <= $2::date
        AND (s.effective_to IS NULL OR $2::date < s.effective_to)
        AND r.kind = $3
        AND r.archived_at IS NULL
      ORDER BY r.scope_level DESC, r.priority DESC, r.id ASC`,
    [subject.legal_entity, date, kind],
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
      .filter(([, definition]) => definition !== null && typeof definition === 'object' && 'default' in definition)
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

/**
 * One side of the `because` comparison: `scope=site(Maint)`. The system scope is
 * bare (`scope=system`, PRD §4.5) — it has no single value worth naming.
 */
function scopeRef(rule: Candidate, subject: TargetingSubject): string {
  if (rule.scopeLevel === SCOPE_LEVELS.system) return 'scope=system'
  const scope = SCOPE_NAME_BY_LEVEL[rule.scopeLevel]
  const value = subjectValueAt(scope, subject) ?? ruleValueAt(rule)
  return value === undefined ? `scope=${scope}` : `scope=${scope}(${value})`
}

export function createPgResolver(compiler: TargetingCompiler): ExplainableResolver {
  return {
    async resolve(
      kind: RuleKind,
      subject: TargetingSubject,
      date: string,
    ): Promise<ExplainableResolution> {
      const candidates = (await loadCandidates(kind, subject, date)).filter((rule) =>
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

      // spec §2.3: `from` says WHICH SCOPE won and why — the comparison, not the
      // value. "the department rule won" is not an answer to "why this number";
      // "scope=department(DEPT-MAINT-CENTRAL) > scope=site(SITE-JPMC)" is.
      const from = runnerUp
        ? `${scopeRef(winner, subject)} > ${scopeRef(runnerUp, subject)}`
        : scopeRef(winner, subject)

      // The same candidate list the winner was chosen from, in the same
      // deterministic order (scope_level DESC, priority DESC, rule_id ASC), so the
      // trace can name every rule that matched and the one that won without a second
      // query (P4-FIX-04). Exactly one entry is the winner.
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
          // The step kind is the rule family's where one exists (PRD §4.5 names its
          // first step `pay_model`); every other kind resolves as a `parameter` step —
          // the targeting/استهداف layer of the display trace.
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
