import { type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'
import { createTargetingCompiler } from '../../kernel/rules/index.js'
import type { ExplainableResolution, ExplainableResolver } from '../../kernel/rules/index.js'
import { resolveFromCandidates, type Candidate, type CandidateRow } from './candidate-resolution.js'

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
 * resolved differently would be a second engine. The law itself lives in
 * `candidate-resolution.ts` and is shared with the new cached live resolver (P4-T13); this
 * file owns only the snapshot candidate LOADER:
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
      return resolveFromCandidates(candidates, kind, subject)
    },
  }
}
