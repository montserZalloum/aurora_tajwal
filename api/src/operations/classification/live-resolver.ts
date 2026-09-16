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
 * P4-FIX-15 — the cache is keyed by the RULE SET a date governs, not by the date.
 *
 * The batch runner resolves eight kinds per record (classification_source, midnight_ph,
 * ot_authorization — the last both for the pass and for the coverage reader — and the
 * four multiplier kinds, plus queue_sla). The candidate rows for a `(kind, rule set)`
 * pair do not depend on the record at all: only `compiler.matches(targeting, subject)`
 * does. A month of records shares ONE governing system rule set, so the old
 * `(legal_entity, date, kind)` cache still issued one candidate query per DATE per kind
 * — 31 × 7 = 217 statements for the red spec's 62-record run, and 217 of the 310
 * round trips `run-statement-count.spec.ts` pins (gate §4's 87,328-statement
 * measurement). The set a date maps to is itself stable inside the run, so the map is
 * cached too, but resolved from ONE read of the entity's `rule_set` windows rather than
 * one read per date: the whole point is that the run's date range is not paid for in
 * round trips either.
 *
 * The cache is safe because it is scoped to ONE resolver instance, which the runner
 * creates fresh per run transaction: an active or superseded set's rules are frozen by
 * INV-15, so within one transaction the candidate list for a set cannot change. The
 * in-memory targeting and priority selection — and therefore every trace and evidence
 * byte — are unchanged.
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

/** One system set's half-open `[effective_from, effective_to)` window, as civil dates. */
type RuleSetWindow = {
  id: string
  effective_from: string
  effective_to: string | null
}

/**
 * Every system rule set that can govern a date for `legalEntityCode` — the same window
 * predicate `resolveActiveRuleSet` uses in `runner.ts` (`status IN ('active',
 * 'superseded')` beside the window, PD-351/P4-FIX-14, kept byte-for-byte), read ONCE
 * for the whole run and resolved in memory per date. The date filter is evaluated in JS
 * because the run's dates are known only one at a time; the half-open window comparison
 * is identical to SQL's `effective_from <= date AND (effective_to IS NULL OR date <
 * effective_to)`.
 */
async function loadRuleSetWindows(legalEntityCode: string): Promise<RuleSetWindow[]> {
  const { rows } = await queryable().query<RuleSetWindow>(
    `SELECT s.id, s.effective_from::text AS effective_from, s.effective_to::text AS effective_to
       FROM rule_set s
       JOIN legal_entity le ON le.id = s.legal_entity_id
      WHERE le.code = $1
        AND s.kind = 'system'
        AND s.status IN ('active', 'superseded')
      ORDER BY s.effective_from, s.id`,
    [legalEntityCode],
  )
  return rows
}

/**
 * Candidates for one rule set and kind, in resolver order — byte-for-byte the kernel
 * resolver's ordering and mapping (`scope_level DESC, priority DESC, id ASC`; a tie
 * HALTS in the law, so `id ASC` fixes only the listing order). The set is already known
 * to be system/active/superseded and to belong to the entity, because it came from
 * `loadRuleSetWindows`.
 */
async function loadLiveCandidates(ruleSetId: string, kind: RuleKind): Promise<Candidate[]> {
  const { rows } = await queryable().query<CandidateRow>(
    `SELECT r.id, r.rule_set_id, r.kind, r.targeting, r.priority, r.scope_level,
            r.template_id, r.parameters, r.notes,
            s.version          AS rule_set_version,
            t.code             AS template_code,
            t.template_version AS template_version,
            t.parameter_schema AS parameter_schema
       FROM rule r
       JOIN rule_set s      ON s.id = r.rule_set_id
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
 * The run-scoped live resolver: same contract as `createPgResolver`, candidates cached
 * per `(legal_entity, kind, rule_set)` and the date → rule set map cached per
 * `(legal_entity, date)`, winner matching per subject.
 */
export function createCachedLiveResolver(): ExplainableResolver {
  const compiler = createTargetingCompiler()
  const candidatesByKey = new Map<string, Candidate[]>()
  const ruleSetIdByDateKey = new Map<string, string | null>()
  const windowsByCode = new Map<string, Promise<RuleSetWindow[]>>()

  function windowsFor(legalEntityCode: string): Promise<RuleSetWindow[]> {
    let pending = windowsByCode.get(legalEntityCode)
    if (pending === undefined) {
      pending = loadRuleSetWindows(legalEntityCode)
      windowsByCode.set(legalEntityCode, pending)
    }
    return pending
  }

  async function ruleSetIdFor(legalEntityCode: string, date: string): Promise<string | null> {
    const key = `${legalEntityCode}|${date}`
    if (ruleSetIdByDateKey.has(key)) return ruleSetIdByDateKey.get(key) ?? null
    const windows = await windowsFor(legalEntityCode)
    const window = windows.find(
      (candidate) =>
        candidate.effective_from <= date &&
        (candidate.effective_to === null || date < candidate.effective_to),
    )
    const id = window?.id ?? null
    ruleSetIdByDateKey.set(key, id)
    return id
  }

  return {
    async resolve(
      kind: RuleKind,
      subject: TargetingSubject,
      date: string,
    ): Promise<ExplainableResolution> {
      const ruleSetId = await ruleSetIdFor(subject.legal_entity, date)
      // A date NO window covers resolves nothing — the truthful answer, and the same
      // `NoRuleResolves` the per-date candidate query produced by returning zero rows.
      if (ruleSetId === null) return resolveFromCandidates([], kind, subject)

      const key = `${subject.legal_entity}|${kind}|${ruleSetId}`
      let candidates = candidatesByKey.get(key)
      if (candidates === undefined) {
        candidates = await loadLiveCandidates(ruleSetId, kind)
        candidatesByKey.set(key, candidates)
      }
      const matched = candidates.filter((rule) => compiler.matches(rule.targeting, subject))
      return resolveFromCandidates(matched, kind, subject)
    },
  }
}
