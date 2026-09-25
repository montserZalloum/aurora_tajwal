import {
  Hours,
  OT_COVERAGE_OUTCOME,
  otAuthorizationParameters,
  type CoverageSubject,
  type OvertimeCoverage,
  type OvertimeCoverageReader,
  type OvertimePolicyResolution,
  type TargetingSubject,
} from '@tajwal/contracts'
import { contractSubject, recordSubject } from '../../../kernel/identity/index.js'
import { type ExplainableResolver, createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx, type Tx } from '../../../platform/db/tx.js'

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
 * P4-FIX-15 — THE CALLER MAY HAND IT THE RUN'S CACHED RESOLVER. When a run passes its own
 * `createCachedLiveResolver()`, the `ot_authorization` candidate list is loaded once for the
 * whole run (`(legal_entity, kind, rule_set)`), so the 31 per-date policy resolutions of a
 * month cost one candidate query plus one window read. The default stays `createResolver()`,
 * so every phase-3 caller and every test that calls `createOvertimeCoverageReader()` with no
 * argument is unchanged.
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
 *
 * P4-FIX-15: the reader instance owns a gate memo, so the gate a contract's records share is
 * read once, not once per record. The memo is scoped to the AMBIENT REQUEST TRANSACTION (see
 * `resetIfTransactionChanged`): inside a run the runner's records and the gate cannot move,
 * while a direct phase-3 caller with no transaction still reads fresh on every call — which
 * is exactly what `batch-seams.spec.ts`'s Domain-Constraint-14 falsifier pins.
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
 * `ot_authorization` parameters, keyed by the full targeting subject and date. The subject
 * is the record's own, from the shared runtime builder (`kernel/identity`'s
 * `recordSubject`) — the same vector the classification runner resolves `ot_authorization`
 * against for the day's hash, so the policy that splits the hours and the rule id the hash
 * records are one resolution. It replaced a `(legal_entity, department, tags: [])` vector
 * under which a site-, contract-, person- or tag-targeted `ot_authorization` rule could
 * never win here. Records sharing a vector still share one resolution.
 *
 * WHAT IS DELIBERATELY NOT CACHED: **mutable consumption.** The per-record
 * `required_above_threshold` reason is derived from that record's own overtime — never
 * reused. P4-FIX-15 moves the discovery of authorised rows into one per-`(department,
 * period)` prefetch INSIDE THE RUN TRANSACTION (where `consumed_seconds` cannot move); a
 * caller with no transaction still reads the pool fresh on every `cover()` — the freshness
 * `batch-seams.spec.ts` pins — and the run consumes ceilings through the splitter's own
 * in-memory accumulator (`third-pass-authorisation.ts`), never by re-reading the column.
 */
function buildPolicyCache(
  resolver: ExplainableResolver,
  subjectOf: CoverageSubjectLookup | undefined,
): {
  otAuthorizationRule(record: CoverageSubject): Promise<OvertimePolicyRule>
} {
  const ruleByKey = new Map<string, Promise<OvertimePolicyRule>>()

  return {
    async otAuthorizationRule(record) {
      const subject = subjectOf?.(record) ?? (await coverageTargetingSubject(record))
      const key = JSON.stringify(subject)
      let pending = ruleByKey.get(key)
      if (pending === undefined) {
        pending = loadOtAuthorizationRule(resolver, subject)
        ruleByKey.set(key, pending)
      }
      return pending
    },
  }
}

/**
 * A caller that already holds the record's targeting subject — the classification run
 * batch-loads every record's in one statement — hands it over here, so no per-record read is
 * issued. `undefined` falls back to reading it.
 */
export type CoverageSubjectLookup = (record: CoverageSubject) => TargetingSubject | undefined

/**
 * The record's own subject; a coverage subject that names no stored record (a caller probing
 * a hypothetical day) falls back to the contract's placement on the entry date.
 */
async function coverageTargetingSubject(record: CoverageSubject): Promise<TargetingSubject> {
  const q = currentTx() ?? appPool()
  const subject =
    (await recordSubject(q, record.attendance_record_id)) ??
    (await contractSubject(q, { employmentContractId: record.employment_contract_id, date: record.entry_date }))
  if (!subject) {
    throw new Error(
      `overtime-coverage-reader: no targeting subject for contract ${record.employment_contract_id}`,
    )
  }
  return subject
}

/** The winner's policy mode, rule id and (for the threshold policy) the period threshold. */
type OvertimePolicyRule = {
  mode: 'required' | 'required_above_threshold' | 'not_required'
  ruleId: string | null
  thresholdSeconds: number | null
}

type PolicyCache = ReturnType<typeof buildPolicyCache>

/** One `ot_authorization` resolution for one targeting subject on its date. */
async function loadOtAuthorizationRule(
  resolver: ExplainableResolver,
  subject: TargetingSubject,
): Promise<OvertimePolicyRule> {
  const resolution = await resolver.resolve('ot_authorization', subject, subject.date)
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
  gateFor: (employmentContractId: string) => Promise<LegalEntityGate>,
): Promise<OvertimePolicyResolution> {
  const gate = await gateFor(record.employment_contract_id)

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

  // The resolved `ot_authorization` rule for the record's targeting subject — memoized per
  // subject (never the gate or the mutable consumption).
  const rule = await cache.otAuthorizationRule(record)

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
 * The prefetched row carries the columns the in-memory search compares in addition to the
 * three `MatchedAuthorization` needs — `scope_kind`/`scope_ref` (the subject match) and the
 * civil `from_date`/`to_date` (the date containment).
 */
type PrefetchedAuthorization = MatchedAuthorization & {
  scope_kind: string
  scope_ref: string
  from_date: string
  to_date: string
}

/**
 * Spec §2.14's search: `status = 'authorised'`, department equal, period contains `date`,
 * scope contains the record per `OT_SCOPE_REF_TARGET`, ordered by `OT_SCOPE_SPECIFICITY`
 * (narrowest first), then `authorised_at`, then `id` (`authorisation.ts:600-616`).
 *
 * P4-FIX-15: ONE read per `(department, period)` of every `status = 'authorised'`
 * authorisation whose `[from_date, to_date]` intersects the month, kept on the reader
 * instance; the per-record search then applies the SAME date predicate and the SAME scope
 * predicate IN ORDER over that list, so `.find` reproduces `ORDER BY … LIMIT 1` exactly.
 * The reader is one instance per run, so the prefetch never spans two runs. Outside a
 * transaction (the phase-3 split service's own callers) this reads the pool, unchanged.
 */
async function prefetchedAuthorizations(
  departmentId: string,
  date: string,
): Promise<PrefetchedAuthorization[]> {
  const period = date.slice(0, 7)
  const periodStart = `${period}-01`
  const periodEnd = lastDayOfMonth(period)
  // The AMBIENT TRANSACTION when there is one (P4-FIX-12c): a classification run opened
  // inside the authorisation writer's own transaction must see the row that transaction
  // just inserted — the same reason `rosterDay()` takes a `tx`.
  const { rows } = await (currentTx() ?? appPool()).query<PrefetchedAuthorization>(
    `SELECT id, hours_ceiling::text AS hours_ceiling, consumed_seconds,
            scope_kind, scope_ref,
            to_char(from_date, 'YYYY-MM-DD') AS from_date,
            to_char(to_date, 'YYYY-MM-DD') AS to_date
       FROM overtime_authorization
      WHERE status = 'authorised'
        AND department_id = $1
        AND from_date <= $3::date AND to_date >= $2::date
      ORDER BY CASE scope_kind
                 WHEN 'person_day' THEN 0
                 WHEN 'person_period' THEN 1
                 WHEN 'contract_period' THEN 2
                 WHEN 'work_package' THEN 3
                 WHEN 'department_period' THEN 4
               END,
               authorised_at, id`,
    [departmentId, periodStart, periodEnd],
  )
  return rows
}

/** The `(department, period)` search applied in order to a record, exactly the SQL's own. */
function matchAuthorizationInOrder(
  rows: readonly PrefetchedAuthorization[],
  record: CoverageSubject,
  departmentId: string,
  date: string,
): MatchedAuthorization | undefined {
  return rows.find(
    (row) =>
      row.from_date <= date &&
      row.to_date >= date &&
      (((row.scope_kind === 'person_day' || row.scope_kind === 'person_period') &&
        row.scope_ref === record.person_id) ||
        (row.scope_kind === 'contract_period' && row.scope_ref === record.employment_contract_id) ||
        (row.scope_kind === 'department_period' && row.scope_ref === departmentId) ||
        (row.scope_kind === 'work_package' && row.scope_ref === record.work_package_id)),
  )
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
  gateFor: (employmentContractId: string) => Promise<LegalEntityGate>,
  authCache: (
    departmentId: string,
    date: string,
  ) => Promise<PrefetchedAuthorization[]>,
): Promise<OvertimeCoverage> {
  const resolution = await resolvePolicy(record, cache, gateFor)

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
  const matched =
    record.department_id === null
      ? undefined
      : matchAuthorizationInOrder(
          await authCache(record.department_id, date),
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

/** The last civil day of a `YYYY-MM` month. */
function lastDayOfMonth(period: string): string {
  const [year, month] = period.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year as number, month as number, 0)).getUTCDate()
  return `${period}-${String(lastDay).padStart(2, '0')}`
}

export function buildOvertimeCoverageReader(
  resolver: ExplainableResolver = createResolver(),
  subjectOf?: CoverageSubjectLookup,
): OvertimeCoverageReader {
  const cache = buildPolicyCache(resolver, subjectOf)
  const gateByContract = new Map<string, Promise<LegalEntityGate>>()
  const authorizationsByPeriod = new Map<string, Promise<PrefetchedAuthorization[]>>()
  /**
   * The transaction the gate/authorisation caches belong to. P4-FIX-15 scopes both to the
   * AMBIENT REQUEST TRANSACTION, not to wall-clock instance lifetime: inside a run the gate
   * and the authorised rows cannot change between records (the task's "one instance per
   * run"), but OUTSIDE one — phase 3's direct `.cover()` callers, and
   * `batch-seams.spec.ts`'s own Domain-Constraint-14 falsifier — a gate or a
   * `consumed_seconds` moved between calls must be observed, so the memo is bypassed and
   * the read goes fresh to the pool. The maps are cleared if the ambient transaction ever
   * changes, so a reused instance never serves one request's rows to another.
   */
  let memoizedTx: Tx | undefined

  const resetIfTransactionChanged = (): Tx | undefined => {
    const tx = currentTx()
    if (tx !== memoizedTx) {
      gateByContract.clear()
      authorizationsByPeriod.clear()
      memoizedTx = tx
    }
    return tx
  }

  const gateFor = (employmentContractId: string): Promise<LegalEntityGate> => {
    if (resetIfTransactionChanged() === undefined) return readLegalEntityGate(employmentContractId)
    let pending = gateByContract.get(employmentContractId)
    if (pending === undefined) {
      pending = readLegalEntityGate(employmentContractId)
      gateByContract.set(employmentContractId, pending)
    }
    return pending
  }

  const authCache = (departmentId: string, date: string): Promise<PrefetchedAuthorization[]> => {
    if (resetIfTransactionChanged() === undefined) return prefetchedAuthorizations(departmentId, date)
    const key = `${departmentId}|${date.slice(0, 7)}`
    let pending = authorizationsByPeriod.get(key)
    if (pending === undefined) {
      pending = prefetchedAuthorizations(departmentId, date)
      authorizationsByPeriod.set(key, pending)
    }
    return pending
  }

  return {
    resolvePolicy: (record) => resolvePolicy(record, cache, gateFor),
    cover: (record, date) => cover(record, date, cache, gateFor, authCache),
  }
}
