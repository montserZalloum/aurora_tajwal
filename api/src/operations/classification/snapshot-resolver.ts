import { type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'
import { createTargetingCompiler } from '../../kernel/rules/index.js'
import type { ExplainableResolution, ExplainableResolver } from '../../kernel/rules/index.js'
import { resolveFromCandidates, type Candidate, type CandidateRow } from './candidate-resolution.js'

/**
 * P4-T09 — a classification-local SNAPSHOT resolver: ONE explicit rule set, ignoring the
 * record's own date.
 *
 * PD-562 (26 Sep 2026) narrowed this file's remaining callers. `classification/runner.ts`'s
 * `runInTransaction` (payroll's in-transaction re-run entry point) no longer uses this
 * resolver — RE-010 found that resolving every record from ONE snapshot re-derives a
 * classification-level rule's WHOLE period the moment payroll runs, erasing the
 * date-scoped split PD-351 requires; it now uses `live-resolver.ts`'s
 * `createCachedLiveResolver()` instead, exactly like the activation hook's
 * `runWithTrigger` path. This resolver remains correct, and still used, for
 * money/payroll's PERIOD-LEVEL kinds (`pay_model`, `ss_policy`, `income_tax`, `eos`,
 * `leave_policy`, `allowance_proration`, `rest_proration`, `ss_allocation` —
 * `run/inputs.ts`, `allowances/calculator.ts`), which are deliberately resolved once at
 * the run's decision-date snapshot, not per record.
 *
 * WHY IT IS NOT `createPgResolver`. Phase 0's resolver loads candidates from the rule set
 * that is ACTIVE ON THE DATE for the subject's legal entity (`resolver.ts`): correct for a
 * live classification, wrong for a period-level payroll quantity, which must stay pinned
 * to the run's OWN decision-date snapshot regardless of what has activated since. This
 * file therefore loads candidates from ONE explicit `rule_set_id`, and it validates
 * nothing about status/dates itself — the caller validates the snapshot before calling it.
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
  const candidatesByKind = new Map<RuleKind, Promise<Candidate[]>>()

  return {
    async resolve(
      kind: RuleKind,
      subject: TargetingSubject,
      _date: string,
    ): Promise<ExplainableResolution> {
      let candidatesPromise = candidatesByKind.get(kind)
      if (candidatesPromise === undefined) {
        candidatesPromise = loadSnapshotCandidates(ruleSetId, kind)
        candidatesByKind.set(kind, candidatesPromise)
        void candidatesPromise.catch(() => {
          if (candidatesByKind.get(kind) === candidatesPromise) candidatesByKind.delete(kind)
        })
      }
      const candidates = (await candidatesPromise).filter((rule) =>
        compiler.matches(rule.targeting, subject),
      )
      return resolveFromCandidates(candidates, kind, subject)
    },
  }
}
