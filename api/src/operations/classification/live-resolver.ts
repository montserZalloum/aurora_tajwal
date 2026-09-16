import { type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'
import { createTargetingCompiler } from '../../kernel/rules/index.js'
import type { ExplainableResolution, ExplainableResolver } from '../../kernel/rules/index.js'
import { resolveFromCandidates, type Candidate, type CandidateRow } from './candidate-resolution.js'

/**
 * P4-T13 — a classification-local, RUN-SCOPED cached LIVE resolver.
 *
 * The batch runner resolves up to eight kinds per record (classification_source,
 * midnight_ph, ot_authorization and the four multiplier kinds, plus the coverage pass).
 * The candidate rows for a `(legal_entity, date, kind)` triple do not depend on the
 * record: only `compiler.matches(targeting, subject)` does. So this resolver caches the
 * CANDIDATE LIST once per triple and still runs the per-subject matching and the full
 * resolution law (`resolveFromCandidates`) for every record, which keeps person, site,
 * department, contract-type, attendance-type and period targeting — and ambiguity —
 * exactly as `createPgResolver` produces them.
 *
 * The cache is safe because it is scoped to ONE resolver instance, which the runner
 * creates fresh per run transaction: the active rule set for a `(code, date)` cannot
 * change inside that transaction, so a cached candidate list is never stale for the run.
 *
 * The candidate query is the phase-0 resolver's own (`kernel/rules/resolver.ts`
 * `loadCandidates`), reproduced here rather than changing the kernel resolver: the
 * snapshot resolver already reproduces the law for the same dependency-law reason, and
 * the kernel resolver's 25 dependants make it a CRITICAL symbol to leave untouched.
 */

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when there is one (tx.ts), the app pool otherwise. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/**
 * Candidates for `(legalEntityCode, date, kind)` in the rule set GOVERNING `date`
 * (`status IN ('active', 'superseded')` — the window is the law, PD-351), in resolver
 * order — byte-for-byte the kernel resolver's predicate, ordering and mapping
 * (`scope_level DESC, priority DESC, id ASC`; a tie HALTS in the law, so `id ASC` fixes
 * only the listing order).
 */
async function loadLiveCandidates(
  legalEntityCode: string,
  date: string,
  kind: RuleKind,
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
    [legalEntityCode, date, kind],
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

/**
 * The run-scoped live resolver: same contract as `createPgResolver`, candidates cached per
 * `(legal_entity, date, kind)`, winner matching per subject.
 */
export function createCachedLiveResolver(): ExplainableResolver {
  const compiler = createTargetingCompiler()
  const candidatesByKey = new Map<string, Candidate[]>()

  return {
    async resolve(
      kind: RuleKind,
      subject: TargetingSubject,
      date: string,
    ): Promise<ExplainableResolution> {
      const key = `${subject.legal_entity}|${date}|${kind}`
      let candidates = candidatesByKey.get(key)
      if (candidates === undefined) {
        candidates = await loadLiveCandidates(subject.legal_entity, date, kind)
        candidatesByKey.set(key, candidates)
      }
      const matched = candidates.filter((rule) => compiler.matches(rule.targeting, subject))
      return resolveFromCandidates(matched, kind, subject)
    },
  }
}
