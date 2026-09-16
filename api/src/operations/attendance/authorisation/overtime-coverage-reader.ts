import {
  Hours,
  OT_COVERAGE_OUTCOME,
  otAuthorizationParameters,
  type CoverageSubject,
  type OvertimeCoverage,
  type OvertimeCoverageReader,
  type OvertimePolicyResolution,
} from '@tajwal/contracts'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

/**
 * `OvertimeCoverageReader` — spec §2.14's `resolvePolicy(record)` and `cover(record, date)`
 * (P3-T10). Re-exported from `../index.js` and built by `authorisation.factories.ts`'s
 * `createOvertimeCoverageReader()`.
 *
 * DOES NOT INVENT A SECOND RESOLVER (domain constraint 10): every resolution goes through
 * `createResolver().resolve('ot_authorization', subject, record.entry_date)` from
 * `kernel/rules`, the same shipped path `per-department-policy.spec.ts`'s own (green) first
 * case and `operations/rostering/flip/pay-impact.ts` already exercise. Resolving at the
 * RECORD's own date, never `today()` — a historical policy resolved at today's date would be
 * wrong on its face, and the resolver hard-filters `effective_from <= date`.
 *
 * READS ONLY WHAT `CoverageSubject` HANDS IT (domain constraint 12): `overtime.seconds` and
 * `entry_date`, never `attendance_record.payable_seconds` or any stored authorisation for
 * `resolvePolicy()` — that is why neither `gate-from-date.spec.ts` nor
 * `per-department-policy.spec.ts` seeds roster cover.
 */

type LegalEntityGate = { code: string; ot_authorization_gate_from: string | null }

/**
 * Domain constraint 14: read fresh on every call, never cached across a request —
 * `legal_entity` survives truncation and `seed-idempotent.spec.ts` leaves the gate ON at
 * 2026-08-01 for every later file in the same vitest process.
 *
 * P3-T10 REWORK item 4: this used to be `SELECT … FROM legal_entity LIMIT 1`, on the claim
 * that there is exactly one row. `legal_entity_one_default` (`0003:23-24`) enforces at most
 * one row with `is_default = true` — it does not cap the TABLE at one row, and «الشركة» is a
 * reserved dimension every scoped table carries (`0003:1-10`). `resolvePolicy(record)` takes
 * no `ScopeContext` (the interface is `packages/contracts`'s own, not this lane's to widen —
 * `authorisation.ts:617-619`), so there is no caller scope to read a legal entity off. What
 * IS available is `CoverageSubject.employment_contract_id` (`authorisation.ts:500`): the
 * RECORD's own contract carries `legal_entity_id` (`0103:145`), so the gate is read through
 * it — one real entity, tied to the subject being resolved, never an arbitrary row a second
 * legal entity would make ambiguous.
 */
async function readLegalEntityGate(employmentContractId: string): Promise<LegalEntityGate> {
  const { rows } = await (currentTx() ?? appPool()).query<LegalEntityGate>(
    `SELECT le.code, le.ot_authorization_gate_from::text AS ot_authorization_gate_from
       FROM employment_contract ec
       JOIN legal_entity le ON le.id = ec.legal_entity_id
      WHERE ec.id = $1`,
    [employmentContractId],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `overtime-coverage-reader: no employment_contract/legal_entity row for contract ${employmentContractId}`,
    )
  }
  return row
}

/**
 * P4-T13 — ONE memoized read behind `resolvePolicy`, per reader instance: the resolved
 * `ot_authorization` parameters, keyed by `(legal_entity, department, date)` — the exact
 * `(legal_entity, department, tags, date)` subject `resolvePolicy` passes to the resolver
 * (tags are always `[]` here). The winning rule for a subject on a date is a property of
 * the rule set, so re-resolving it for every record of the same cohort is pure waste.
 *
 * WHAT IS DELIBERATELY NOT CACHED: **the legal-entity gate** and **mutable consumption.**
 *
 *   - `readLegalEntityGate` is Domain Constraint 14's fresh read (see its own comment) and
 *     is NOT memoized here. `tx.ts` opens every transaction at PostgreSQL's DEFAULT
 *     isolation, READ COMMITTED — not REPEATABLE READ — so a value read once is not even
 *     stable inside one run transaction; and `legal_entity.ot_authorization_gate_from` is
 *     precisely the preserved global a `withAttendanceSettings` caller moves between
 *     calls. `resolvePolicy` calls it directly, once per record.
 *   - `findCoveringAuthorization` reads `overtime_authorization.status`/`consumed_seconds`
 *     fresh on every `cover()`, and the per-record `required_above_threshold` reason is
 *     derived from that record's own overtime — never reused.
 */
function buildPolicyCache(): {
  otAuthorizationRule(
    legalEntityCode: string,
    departmentId: string | null,
    date: string,
  ): Promise<OvertimePolicyRule>
} {
  const ruleByKey = new Map<string, Promise<OvertimePolicyRule>>()

  return {
    otAuthorizationRule(legalEntityCode, departmentId, date) {
      const key = `${legalEntityCode}|${departmentId ?? ''}|${date}`
      let pending = ruleByKey.get(key)
      if (pending === undefined) {
        pending = loadOtAuthorizationRule(legalEntityCode, departmentId, date)
        ruleByKey.set(key, pending)
      }
      return pending
    },
  }
}

/** The winner's policy mode, rule id and (for the threshold policy) the period threshold. */
type OvertimePolicyRule = {
  mode: 'required' | 'required_above_threshold' | 'not_required'
  ruleId: string | null
  thresholdSeconds: number | null
}

type PolicyCache = ReturnType<typeof buildPolicyCache>

/** One `ot_authorization` resolution for a `(legal_entity, department, date)` subject. */
async function loadOtAuthorizationRule(
  legalEntityCode: string,
  departmentId: string | null,
  date: string,
): Promise<OvertimePolicyRule> {
  // Domain constraint 10: `legal_entity` is the CODE, `department` is the RECORD's own
  // department_id (nullable — a record with none matches only the kept system default),
  // `tags: []` is required.
  const resolution = await createResolver().resolve(
    'ot_authorization',
    {
      legal_entity: legalEntityCode,
      department: departmentId ?? undefined,
      tags: [],
      date,
    },
    date,
  )
  const params = otAuthorizationParameters.parse(resolution.parameters)
  const ruleId = resolution.rule.id
  if (params.mode === 'not_required') {
    return { mode: 'not_required', ruleId, thresholdSeconds: null }
  }
  if (params.mode === 'required_above_threshold') {
    // Domain constraint 9: converted ONCE, via `Hours.fromDecimalHours` — never decimal-hour
    // comparison, never `Number(s) * 3600`. A misconfigured rule (not a whole number of
    // seconds) throws `RangeError` here and is NOT caught (domain constraint 9, PD-188).
    const threshold = Hours.fromDecimalHours(params.threshold_hours_per_period)
    return { mode: 'required_above_threshold', ruleId, thresholdSeconds: threshold.seconds }
  }
  return { mode: 'required', ruleId, thresholdSeconds: null }
}

async function resolvePolicy(
  record: CoverageSubject,
  cache: PolicyCache,
): Promise<OvertimePolicyResolution> {
  // Domain Constraint 14: read FRESH on every call, never memoized (`buildPolicyCache`).
  const gate = await readLegalEntityGate(record.employment_contract_id)

  // THE GATE HAS A DATE (domain constraint 7, PD-13). Strict `<`: an entry dated exactly ON
  // the gate is NOT exempt. NULL means the gate is off everywhere, not an edge case.
  if (gate.ot_authorization_gate_from !== null && record.entry_date < gate.ot_authorization_gate_from) {
    return { policy: 'not_required', reason: 'pre_gate_date', rule_id: null, threshold: null }
  }

  // BR-21 (domain constraint 11): a different answer from `not_required` — the gate-shaped
  // pre-emption of the rule lookup applies here too, so `rule_id` stays null. Untested by this
  // wave's four spec files (none seeds `overtime_eligible: false`); implemented per spec §2.14
  // and the CoverageSubject doc block rather than left unhandled.
  if (!record.overtime_eligible) {
    return { policy: 'not_required', reason: 'contract_not_eligible', rule_id: null, threshold: null }
  }

  // The resolved `ot_authorization` rule for `(legal_entity, department, date)` — the same
  // subject for every record sharing them, so it is memoized (never the gate or the
  // mutable consumption).
  const rule = await cache.otAuthorizationRule(
    gate.code,
    record.department_id,
    record.entry_date,
  )

  if (rule.mode === 'not_required') {
    return {
      policy: 'not_required',
      reason: 'department_not_required',
      rule_id: rule.ruleId,
      threshold: null,
    }
  }

  if (rule.mode === 'required_above_threshold') {
    // Domain constraint 8: strict `>` — AT the threshold is NOT above it (PD-183). The
    // threshold itself is resolution-stable; only this record's overtime decides the reason.
    const thresholdSeconds = rule.thresholdSeconds as number
    const reason = record.overtime.seconds > thresholdSeconds ? 'no_authorisation' : 'below_threshold'
    return {
      policy: 'required_above_threshold',
      reason,
      rule_id: rule.ruleId,
      threshold: { seconds: thresholdSeconds },
    }
  }

  // mode === 'required'. No authorisation has been looked up yet — `no_authorisation` is the
  // placeholder `cover()` overwrites once it actually searches `overtime_authorization`.
  return { policy: 'required', reason: 'no_authorisation', rule_id: rule.ruleId, threshold: null }
}

type MatchedAuthorization = {
  id: string
  hours_ceiling: string | null
  consumed_seconds: number
}

/**
 * Spec §2.14's search: `status = 'authorised'`, department equal, period contains `date`,
 * scope contains the record per `OT_SCOPE_REF_TARGET`, ordered by `OT_SCOPE_SPECIFICITY`
 * (narrowest first), then `authorised_at`, then `id` (`authorisation.ts:600-616`).
 */
async function findCoveringAuthorization(
  record: CoverageSubject,
  departmentId: string,
  date: string,
): Promise<MatchedAuthorization | undefined> {
  // The AMBIENT TRANSACTION when there is one (P4-FIX-12c): a classification run opened
  // inside the authorisation writer's own transaction must see the row that transaction
  // just inserted — the same reason `rosterDay()` takes a `tx`. Outside a transaction (the
  // phase-3 split service's own callers) this is the pool, unchanged.
  const { rows } = await (currentTx() ?? appPool()).query<MatchedAuthorization>(
    `SELECT id, hours_ceiling::text AS hours_ceiling, consumed_seconds
       FROM overtime_authorization
      WHERE status = 'authorised'
        AND department_id = $1
        AND from_date <= $2::date AND to_date >= $2::date
        AND (
          (scope_kind IN ('person_day', 'person_period') AND scope_ref = $3)
          OR (scope_kind = 'contract_period' AND scope_ref = $4)
          OR (scope_kind = 'department_period' AND scope_ref = $1)
          OR (scope_kind = 'work_package' AND scope_ref = $5)
        )
      ORDER BY CASE scope_kind
                 WHEN 'person_day' THEN 0
                 WHEN 'person_period' THEN 1
                 WHEN 'contract_period' THEN 2
                 WHEN 'work_package' THEN 3
                 WHEN 'department_period' THEN 4
               END,
               authorised_at, id
      LIMIT 1`,
    [departmentId, date, record.person_id, record.employment_contract_id, record.work_package_id],
  )
  return rows[0]
}

/**
 * Phase 4's caller (spec §2.14). Untested by this wave's four spec files —
 * `per-department-policy.spec.ts` and `gate-from-date.spec.ts` both say so in their own
 * headers ("`.cover()` … is phase 4's territory, not `.resolvePolicy()`'s") — implemented in
 * full per `authorisation.ts:600-620`'s own contract rather than left throwing, since
 * `OvertimeCoverageReader` is this task's named deliverable.
 */
async function cover(
  record: CoverageSubject,
  date: string,
  cache: PolicyCache,
): Promise<OvertimeCoverage> {
  const resolution = await resolvePolicy(record, cache)

  if (
    resolution.reason === 'pre_gate_date' ||
    resolution.reason === 'department_not_required' ||
    resolution.reason === 'below_threshold'
  ) {
    return {
      ...resolution,
      outcome: OT_COVERAGE_OUTCOME[resolution.reason],
      authorization_id: null,
      remaining: null,
      covered: record.overtime,
      uncovered: { seconds: 0 },
    }
  }

  if (resolution.reason === 'contract_not_eligible') {
    return {
      ...resolution,
      outcome: OT_COVERAGE_OUTCOME[resolution.reason],
      authorization_id: null,
      remaining: null,
      covered: { seconds: 0 },
      uncovered: record.overtime,
    }
  }

  // resolution.reason === 'no_authorisation' (the policy REQUIRES cover) — a record with no
  // department matches nothing (0301's own nullable column, `authorisation.ts:487-499`).
  const matched = record.department_id === null ? undefined : await findCoveringAuthorization(
    record,
    record.department_id,
    date,
  )

  if (!matched) {
    return {
      ...resolution,
      outcome: 'unauthorised',
      authorization_id: null,
      remaining: null,
      covered: { seconds: 0 },
      uncovered: record.overtime,
    }
  }

  if (matched.hours_ceiling === null) {
    return {
      ...resolution,
      reason: 'authorised',
      outcome: 'covered',
      authorization_id: matched.id,
      remaining: null,
      covered: record.overtime,
      uncovered: { seconds: 0 },
    }
  }

  const ceilingSeconds = Hours.fromDecimalHours(matched.hours_ceiling).seconds
  const remainingSeconds = Math.max(ceilingSeconds - matched.consumed_seconds, 0)
  const coveredSeconds = Math.min(record.overtime.seconds, remainingSeconds)
  const uncoveredSeconds = record.overtime.seconds - coveredSeconds

  return {
    ...resolution,
    reason: uncoveredSeconds > 0 ? 'ceiling_exhausted' : 'authorised',
    outcome: uncoveredSeconds > 0 ? 'unauthorised' : 'covered',
    authorization_id: matched.id,
    remaining: { seconds: remainingSeconds },
    covered: { seconds: coveredSeconds },
    uncovered: { seconds: uncoveredSeconds },
  }
}

export function buildOvertimeCoverageReader(): OvertimeCoverageReader {
  const cache = buildPolicyCache()
  return {
    resolvePolicy: (record) => resolvePolicy(record, cache),
    cover: (record, date) => cover(record, date, cache),
  }
}
