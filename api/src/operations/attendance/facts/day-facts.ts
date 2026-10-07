import {
  NoRuleResolves,
  absencePolicyParameters,
  gracePolicyParameters,
  latenessPolicyParameters,
  type AttendanceDayFact,
  type AttendanceDayStatus,
  type AttendanceMonthSummary,
  type LatenessFact,
  type QueueKind,
  type RuleKind,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { contractSubjects, type ContractSubjectKey } from '../../../kernel/identity/index.js'
import { leaveDayIsPaid } from '../../../kernel/leave/tier-pct.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { type Resolution } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { createCachedLiveResolver } from '../../classification/live-resolver.js'
import { rosterDays, type RosterDay } from '../../rostering/index.js'
import { scopedByLegalEntity } from '../grid/grid-support.js'
import { shiftStartsFor, type ShiftStart } from '../records/shift-window.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { fixedPayExemptVerdicts } from './fixed-pay-exempt.js'

/**
 * RE-008/PD-568/PD-569 follow-up (27 Sep 2026, coordinator) — every read in this file now
 * goes through the AMBIENT transaction when one is in scope, the SAME `queryable()` pattern
 * `resolver.ts`, `money/payroll/run/inputs.ts` and `classification/snapshot-resolver.ts`
 * already use. Before this, every helper here read `appPool()` directly — a SEPARATE
 * connection, invisible to a caller's own uncommitted transaction (Postgres MVCC) — which is
 * exactly why `kind-preview.ts`'s dry-run rollback could not preview `lateness_policy`/
 * `absence_policy` at day grain: calling `attendanceDayFacts()` from inside the preview's
 * hypothetical activation would have read the CURRENTLY COMMITTED `attendance_record`
 * (before `repayOpenRecords`'s own re-pay) on a second connection, not what the preview's
 * own reprocessing just wrote.
 *
 * `currentTx()` is `undefined` for every EXISTING caller (`person-month.service.ts`'s T-4
 * read, `api/test/operations/attendance/day-facts.spec.ts` — neither opens a transaction
 * around this call), so `queryable()` falls back to `appPool()` exactly as before: this is
 * additive, not a behaviour change, for every caller outside a transaction.
 */
type Queryable = Pick<pg.Pool, 'query'>
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/**
 * Attendance day facts (attendance-policy review, 24 Sep 2026; phase 1). The ONE place a
 * rostered day is judged present / absent / pending and a late arrival is counted. Screens
 * consume the result (T-4 first, closing G-21); none of them carries a grace value, an
 * absence definition or a lateness formula.
 *
 * DERIVED ON READ, like `rosterDays`: nothing is stored, so there is nothing to refresh and
 * nothing to go stale, and nothing here writes. Nothing here moves money either — a late
 * arrival already costs paid hours through the device span, so any future deduction is a
 * separate consequence rule designed against double charging, never a branch in this file.
 *
 * WHAT IS POLICY AND WHAT IS NOT. The day's status order (`statusOf`) is the domain: a day
 * outside the contract, unrostered, a public holiday, a rest day, approved leave, a
 * fingerprint-exempt worker's day, or a day not yet over is never an absence, and a
 * zero-hour record is never attendance. What a site may configure is resolved per day,
 * through the shared runtime subject (`kernel/identity`'s `contractSubjects` — the record's
 * placement when there is one), from the rule set GOVERNING that date:
 *
 *   - `absence_policy.incomplete_day` — an unattended work day held by an unresolved review
 *     item is `pending` (default) or `absent`. No absence policy in effect ⇒ `not_assessed`,
 *     never a guessed `absent`;
 *   - `grace_policy.lateness_grace_minutes` — the grace station D already reads for its
 *     `grace` adjustment, so the flag and the count share one number; no grace rule, or one
 *     switched off, is a grace of zero;
 *   - `lateness_policy.count_mode` — `from_shift_start` or `beyond_grace`. No lateness policy
 *     in effect ⇒ the present day's lateness is `not_assessed` (`no_policy`).
 *
 * A rule kind added after a rule set was activated is not in that set (INV-15 freezes it),
 * so a date governed by an older set honestly reads `not_assessed` until a successor that
 * carries the kind is activated. Rules are never applied backwards.
 */

/**
 * The review items that can still PRODUCE attendance for a person-day: a punch waiting for
 * its pair or its state, and a day whose punches have not been attributed to a contract.
 * Items that exist only beside an existing record (a stale reference, a midnight choice)
 * do not hold a day — the record already decides it.
 */
const PRESENCE_HOLDING_KINDS: readonly QueueKind[] = [
  'unpaired_punch',
  'orphan_out',
  'punch_state_breach',
  'attribution_ambiguous',
]

export type AttendanceDayFactsQuery = {
  employmentContractIds: readonly string[]
  /** Inclusive, `yyyy-MM-dd`. */
  from: string
  /** Inclusive, `yyyy-MM-dd`. */
  to: string
}

type AttendanceDayFactsOptions = {
  /** Gate reader only needs unattended work days that could be an unassessed gap. */
  unassessedDayGapsOnly?: boolean
  /** The gate already loaded these exact dated verdicts before calling this reader. */
  exemptVerdicts?: ReadonlyMap<string, { exempt: boolean }>
}

type ContractRow = {
  id: string
  person_id: string
  effective_from: string
  effective_to: string | null
  fingerprint_exempt: boolean
}

type RecordDay = {
  payable_seconds: number
  first_in_at: string | null
  site_id: string
  department_id: string | null
  work_package_id: string | null
}

function key(contractId: string, date: string): string {
  return `${contractId}|${date}`
}

function eachDate(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    out.push(new Date(at).toISOString().slice(0, 10))
  }
  return out
}

async function loadContracts(ctx: ScopeContext, ids: readonly string[]): Promise<ContractRow[]> {
  const query = scopedByLegalEntity(
    {
      text: `SELECT ec.id, ec.person_id, ec.effective_from::text AS effective_from,
                    ec.effective_to::text AS effective_to, p.fingerprint_exempt
               FROM employment_contract ec
               JOIN person p ON p.id = ec.person_id
              WHERE ec.id = ANY($1::text[])`,
      values: [[...ids]],
    },
    ctx,
    'ec.legal_entity_id',
  )
  const { rows } = await queryable().query<ContractRow>(query.text, query.values)
  return rows
}

/**
 * One entry per contract-day with a record: Σ payable over the day's records (a day can
 * carry more than one statement), the earliest arrival (punch pair or manual), and the
 * placement of the day's earliest record — where the work happened, for the rule subject.
 */
async function loadRecordDays(
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, RecordDay>> {
  const { rows } = await queryable().query<{
    employment_contract_id: string
    entry_date: string
    payable_seconds: number
    first_in_at: Date | null
    site_id: string
    department_id: string | null
    work_package_id: string | null
  }>(
    `SELECT ar.employment_contract_id, to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date,
            SUM(ar.payable_seconds) OVER w                                 AS payable_seconds,
            MIN(pp.in_at) OVER w                                           AS first_in_at,
            ar.site_id, ar.department_id, ar.work_package_id,
            ROW_NUMBER() OVER (PARTITION BY ar.employment_contract_id, ar.entry_date
                               ORDER BY pp.in_at NULLS LAST, ar.id) AS n
       FROM attendance_record ar
       LEFT JOIN LATERAL (
         SELECT MIN(p.in_at) AS in_at
           FROM punch_pair p
          WHERE p.person_id = ar.person_id
            AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
       ) pp ON TRUE
      WHERE ar.employment_contract_id = ANY($1::text[])
        AND ar.entry_date BETWEEN $2::date AND $3::date
        AND NOT ar.voided_by_reattribution
     WINDOW w AS (PARTITION BY ar.employment_contract_id, ar.entry_date)`,
    [[...contractIds], from, to],
  )
  const out = new Map<string, RecordDay>()
  for (const row of rows as Array<(typeof rows)[number] & { n: number | string }>) {
    if (Number(row.n) !== 1) continue
    out.set(key(row.employment_contract_id, row.entry_date), {
      payable_seconds: Number(row.payable_seconds),
      first_in_at: row.first_in_at ? row.first_in_at.toISOString() : null,
      site_id: row.site_id,
      department_id: row.department_id,
      work_package_id: row.work_package_id,
    })
  }
  return out
}

/**
 * Approved leave by contract-day, with the PAID flag of the leave day — PD-673 §12.3b.
 *
 * `leave_request` is the payroll module's table, read here by SQL and never by import
 * (CONVENTIONS §1 forbids the import; `rostering/holiday-impact.ts` reads `payslip` the same
 * way): an approved leave day is a fact about the day, not a price.
 *
 * THE PAID FLAG IS THE TIER PERCENTAGE, not a type-level flag. `leave_type` carries no
 * `is_paid`, and a type is not paid or unpaid anyway: `leave_tier.pay_percentage` varies by
 * day, and the statutory sick schedule has conditional 50 % / 0 % tiers. So the day fact
 * asks `kernel/leave/tier-pct.ts` — the SAME resolution `money/payroll/leave/pay.calculator.ts`
 * prices a line with (WS-X1 moved it to a neutral module so both can share it; a second tier
 * walk here would be exactly the drift PD-308 calls a defect). A day is paid when the
 * applicable tier's percentage is above zero.
 */
async function loadLeaveDays(
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, { paid: boolean }>> {
  const { rows } = await queryable().query<{
    employment_contract_id: string
    date: string
    from_date: string
    day_index: number
    leave_type_id: string
    type_code: string
    tier_applied: Array<Record<string, unknown>> | null
  }>(
    `SELECT lr.employment_contract_id, to_char(d::date, 'YYYY-MM-DD') AS date,
            to_char(lr.from_date, 'YYYY-MM-DD') AS from_date,
            (d::date - lr.from_date)::int AS day_index,
            lr.leave_type_id, lt.code AS type_code, lr.tier_applied
       FROM leave_request lr
       JOIN leave_type lt ON lt.id = lr.leave_type_id
       CROSS JOIN LATERAL generate_series(GREATEST(lr.from_date, $2::date), LEAST(lr.to_date, $3::date),
                                          INTERVAL '1 day') d
      WHERE lr.employment_contract_id = ANY($1::text[])
        AND lr.status = 'approved'
        AND lr.from_date <= $3::date AND lr.to_date >= $2::date`,
    [[...contractIds], from, to],
  )
  if (rows.length === 0) return new Map()

  // The `leave_policy` schedule is resolved once per contract — the tier walk itself is the
  // shared one, and a month of leave must not re-resolve the rule per day.
  const policyFor = policyResolver()
  const parametersByContract = new Map<string, Record<string, unknown>>()
  await Promise.all(
    [...new Set(rows.map((row) => row.employment_contract_id))].map(async (contractId) => {
      const [subject] = await contractSubjects(queryable(), [
        { employmentContractId: contractId, date: rows[0]!.date },
      ])
      const policy = subject ? await policyFor('leave_policy', subject) : null
      parametersByContract.set(contractId, policy?.resolution.parameters ?? {})
    }),
  )

  const out = new Map<string, { paid: boolean }>()
  for (const row of rows) {
    const k = key(row.employment_contract_id, row.date)
    const paid = await leaveDayIsPaid(queryable(), {
      tierApplied: row.tier_applied,
      leaveTypeId: row.leave_type_id,
      typeCode: row.type_code,
      policyParameters: parametersByContract.get(row.employment_contract_id) ?? {},
      dayIndex: row.day_index + 1,
    })
    const seen = out.get(k)
    // Overlapping approved requests: a PAID day wins, so a day is never read as unpaid
    // because an unpaid request happened to be evaluated last.
    if (seen === undefined || (!seen.paid && paid)) out.set(k, { paid })
  }
  return out
}

/** The actual unresolved presence-holding queue rows, with the id T-7 uses to resolve them. */
export async function readPresenceHoldingItems(
  q: Pick<pg.Pool, 'query'>,
  personIds: readonly string[],
  from: string,
  to: string,
): Promise<Array<{ id: string; person_id: string; date: string; kind: QueueKind }>> {
  if (personIds.length === 0) return []
  const { rows } = await q.query<{ id: string; person_id: string; date: string; kind: QueueKind }>(
    `SELECT q.id, pe.person_id,
            to_char(pe.entry_date_provisional, 'YYYY-MM-DD') AS date, q.kind
       FROM review_queue_item q
       JOIN punch_event pe ON pe.id = q.subject_ref ->> 'punch_event_id'
      WHERE q.kind = ANY($4::text[])
        AND q.status <> 'resolved'
        AND pe.person_id = ANY($1::text[])
        AND pe.entry_date_provisional BETWEEN $2::date AND $3::date
     UNION
     SELECT q.id, q.subject_ref ->> 'person_id',
            q.subject_ref ->> 'entry_date', q.kind
       FROM review_queue_item q
      WHERE q.kind = ANY($4::text[])
        AND q.status <> 'resolved'
        AND q.subject_ref ->> 'person_id' = ANY($1::text[])
        AND (q.subject_ref ->> 'entry_date')::date BETWEEN $2::date AND $3::date
        -- PD-673: a hold whose SUBJECT no longer exists must not hold a day (owner ruling,
        -- 3 Oct). attribution_ambiguous is raised about a person-day's UNATTRIBUTED punch
        -- pair: the thing that needs deciding is «which contract does this pair belong to».
        -- Once every pair on that person-day carries a contract, the ambiguity is settled in
        -- fact and the open item is stale — it describes a decision that can no longer be made,
        -- and its only admissible resolution says so out loud, refusing with
        -- «there is no current unattributed punch pair left on this person-day»
        -- (queue.service.ts's assignAttributionContracts). Left counting, it makes the day
        -- pending forever, and under the cut-over (R10) a pending day with no record is an
        -- unassessed_day gap that refuses the whole payroll/billing run for a day nothing is
        -- waiting to decide: the second contract reads pending, its payment run can never
        -- start, and the unassessed-day gate reports it forever.
        --
        -- The predicate is deliberately the SAME one the refusal uses, so the reader and the
        -- writer cannot disagree about what «the subject still exists» means, and it is
        -- superseded_by_pair_id IS NULL for the same reason the refusal is: a superseded
        -- pair is evidence, not a pending decision. The other three kinds are untouched —
        -- a punch that is still there is still waiting to be paired, whatever the contract.
        AND NOT (
          q.kind = 'attribution_ambiguous'
          AND NOT EXISTS (
            SELECT 1 FROM punch_pair pp
             WHERE pp.legal_entity_id = q.legal_entity_id
               AND pp.person_id = q.subject_ref ->> 'person_id'
               AND pp.entry_date = (q.subject_ref ->> 'entry_date')::date
               AND pp.employment_contract_id IS NULL
               AND pp.superseded_by_pair_id IS NULL
          )
        )`,
    [[...personIds], from, to, [...PRESENCE_HOLDING_KINDS]],
  )
  return rows.map((row) => ({
    id: row.id,
    person_id: row.person_id,
    date: row.date,
    kind: row.kind,
  }))
}

/** Unresolved presence-holding review items by person-day. */
async function loadHoldingItems(
  personIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, QueueKind[]>> {
  const rows = await readPresenceHoldingItems(queryable(), personIds, from, to)
  const out = new Map<string, QueueKind[]>()
  for (const row of rows) {
    const k = key(row.person_id, row.date)
    const list = out.get(k) ?? []
    if (!list.includes(row.kind)) list.push(row.kind)
    out.set(k, list.toSorted())
  }
  return out
}

type ResolvedPolicy = { resolution: Resolution; enabled: boolean }

/**
 * `(kind, subject)` → the winning rule, memoized for the call. `NoRuleResolves` is a real
 * answer here (no policy in effect on the date); any other failure — an ambiguity above
 * all — is a defect in the rule set and propagates, never silently guessed around.
 */
function policyResolver(): (kind: RuleKind, subject: TargetingSubject) => Promise<ResolvedPolicy | null> {
  // `attendanceDayFacts` resolves policies at day grain. Candidate rules are shared by
  // every day in a governing rule set, so keep one live resolver for this facts read rather
  // than issuing the same candidate query once per contract-day. Winner matching, tie
  // handling, and the NoRuleResolves fallback remain the shared resolver's behavior.
  const resolver = createCachedLiveResolver()
  const memo = new Map<string, Promise<ResolvedPolicy | null>>()
  return (kind, subject) => {
    const memoKey = `${kind}|${JSON.stringify(subject)}`
    let pending = memo.get(memoKey)
    if (pending === undefined) {
      pending = resolver.resolve(kind, subject, subject.date).then(
        (resolution) => ({ resolution, enabled: resolution.parameters.enabled !== false }),
        (error: unknown) => {
          if (error instanceof NoRuleResolves) return null
          throw error
        },
      )
      memo.set(memoKey, pending)
    }
    return pending
  }
}

/**
 * The domain's status order for a day before any policy is consulted; `work` needs one.
 *
 * PD-673 R9 (PD-545 amended) — the ONE change to this order: `exempt` is evaluated BEFORE
 * `not_rostered`, so an unrostered employed day of a fixed-pay exempt contract is `exempt`
 * rather than `not_rostered`. Study §12.3b depends on it: two of eleven live exempt July
 * contracts carry no roster, so under the old order they read 0 entitled days and the SS
 * day count would under-count them.
 *
 * Public holiday, rest and leave keep their precedence OVER `exempt` on a rostered day, so
 * an exempt worker on a recognised holiday is `public_holiday` and on leave is `leave` —
 * §12.3b counts those days for the exempt too, and the day state is what says which.
 *
 * `exempt` is the VERDICT of the one dated, per-contract predicate (`fixed-pay-exempt.ts`),
 * not the raw `person.fingerprint_exempt` flag: a flagged person whose contract fails the
 * predicate is a configuration conflict and is attendance-based (OD-6, §12.0), so their day
 * must NOT read `exempt`.
 */
function statusOf(
  contract: ContractRow,
  date: string,
  roster: RosterDay | undefined,
  onLeave: boolean,
  businessToday: string,
  exempt: boolean,
): AttendanceDayStatus | 'work' {
  if (date < contract.effective_from || (contract.effective_to !== null && date >= contract.effective_to)) {
    return 'not_employed'
  }
  if (roster && roster.source !== 'none' && roster.day_kind !== null) {
    if (roster.day_kind === 'public_holiday') return 'public_holiday'
    if (roster.day_kind === 'rest') return 'rest'
    if (onLeave) return 'leave'
    if (exempt) return 'exempt'
    if (date >= businessToday) return 'upcoming'
    return 'work'
  }
  // R9: the predicate is consulted before `not_rostered`, never after it.
  if (exempt) return 'exempt'
  return 'not_rostered'
}

async function latenessOf(
  subject: TargetingSubject,
  record: RecordDay,
  shift: ShiftStart | undefined,
  policyFor: ReturnType<typeof policyResolver>,
): Promise<Pick<AttendanceDayFact, 'lateness' | 'lateness_not_assessed'>> {
  const latenessPolicy = await policyFor('lateness_policy', subject)
  if (!latenessPolicy || !latenessPolicy.enabled) return { lateness: null, lateness_not_assessed: 'no_policy' }
  if (!shift) return { lateness: null, lateness_not_assessed: 'no_shift_window' }
  if (record.first_in_at === null) return { lateness: null, lateness_not_assessed: 'no_arrival_time' }

  const { count_mode } = latenessPolicyParameters.parse(latenessPolicy.resolution.parameters)
  const gracePolicy = await policyFor('grace_policy', subject)
  const graceMinutes =
    gracePolicy && gracePolicy.enabled
      ? gracePolicyParameters.parse(gracePolicy.resolution.parameters).lateness_grace_minutes
      : 0
  const graceSeconds = graceMinutes * 60

  const lateSeconds = Math.max(
    0,
    Math.floor((Date.parse(record.first_in_at) - Date.parse(shift.startsAt)) / 1000),
  )
  const withinGrace = lateSeconds > 0 && lateSeconds <= graceSeconds
  let counted = 0
  if (lateSeconds > graceSeconds) counted = count_mode === 'beyond_grace' ? lateSeconds - graceSeconds : lateSeconds

  const lateness: LatenessFact = {
    expected_start: shift.windowStart,
    first_in_at: record.first_in_at,
    late_seconds: lateSeconds,
    counted_seconds: counted,
    within_grace: withinGrace,
    grace_minutes: gracePolicy && gracePolicy.enabled ? graceMinutes : 0,
    count_mode,
    lateness_rule_id: latenessPolicy.resolution.rule.id,
    grace_rule_id: gracePolicy && gracePolicy.enabled ? gracePolicy.resolution.rule.id : null,
  }
  return { lateness, lateness_not_assessed: null }
}

/**
 * Every day in `[from, to]` of every named contract the caller's scope can see, judged.
 * Ordered by contract, then date. A contract outside the scope yields nothing.
 */
export async function attendanceDayFacts(
  ctx: ScopeContext,
  query: AttendanceDayFactsQuery,
): Promise<AttendanceDayFact[]> {
  return readAttendanceDayFacts(ctx, query)
}

/**
 * The payroll/billing gate's narrow fact read. Recorded positive-attendance days cannot be
 * unassessed gaps; skipping their lateness and policy resolution preserves the gate result
 * while avoiding work the gate discards immediately afterwards. Zero-pay records still run
 * through the full unattended policy path, and the caller uses its same record set to exclude
 * them from the gap list.
 */
export async function attendanceDayFactsForUnassessedDayGaps(
  ctx: ScopeContext,
  query: AttendanceDayFactsQuery,
  exemptVerdicts: ReadonlyMap<string, { exempt: boolean }>,
): Promise<AttendanceDayFact[]> {
  return readAttendanceDayFacts(ctx, query, {
    unassessedDayGapsOnly: true,
    exemptVerdicts,
  })
}

async function readAttendanceDayFacts(
  ctx: ScopeContext,
  query: AttendanceDayFactsQuery,
  options: AttendanceDayFactsOptions = {},
): Promise<AttendanceDayFact[]> {
  if (query.employmentContractIds.length === 0) return []
  const contracts = await loadContracts(ctx, query.employmentContractIds)
  if (contracts.length === 0) return []
  const contractIds = contracts.map((contract) => contract.id).toSorted()
  const { from, to } = query
  const personIds = [...new Set(contracts.map((contract) => contract.person_id))]
  const readShifts = () =>
    options.unassessedDayGapsOnly
      ? Promise.resolve(new Map<string, ShiftStart>())
      : shiftStartsFor(queryable(), contractIds, from, to)
  const readExemptVerdicts = () =>
    options.exemptVerdicts
      ? Promise.resolve(options.exemptVerdicts)
      : fixedPayExemptVerdicts(contractIds, from, to)

  let roster: RosterDay[]
  let records: Map<string, RecordDay>
  let leave: Map<string, { paid: boolean }>
  let holding: Map<string, QueueKind[]>
  let shifts: Map<string, ShiftStart>
  let exempt: ReadonlyMap<string, { exempt: boolean }>
  if (currentTx()) {
    // A pg transaction client accepts one query at a time. Keep the same read order without
    // Promise.all queuing six statements on that one client.
    roster = await rosterDays(contractIds, from, to, 'payroll', currentTx())
    records = await loadRecordDays(contractIds, from, to)
    leave = await loadLeaveDays(contractIds, from, to)
    holding = await loadHoldingItems(personIds, from, to)
    shifts = await readShifts()
    exempt = await readExemptVerdicts()
  } else {
    ;[roster, records, leave, holding, shifts, exempt] = await Promise.all([
      rosterDays(contractIds, from, to, 'payroll'),
      loadRecordDays(contractIds, from, to),
      loadLeaveDays(contractIds, from, to),
      loadHoldingItems(personIds, from, to),
      readShifts(),
      // R9: the exempt verdict is the one dated, per-contract predicate, not the person flag.
      readExemptVerdicts(),
    ])
  }
  const rosterByKey = new Map(roster.map((day) => [key(day.employment_contract_id, day.date), day]))
  const businessToday = today()
  const dates = eachDate(from, to)
  const exemptByKey = exempt

  // First pass: the domain's order. Only a rostered work day that is over needs a policy.
  type Pending = { contract: ContractRow; date: string; status: AttendanceDayStatus | 'work' }
  const days: Pending[] = []
  for (const contract of contracts.toSorted((a, b) => a.id.localeCompare(b.id))) {
    for (const date of dates) {
      const k = key(contract.id, date)
      days.push({
        contract,
        date,
        status: statusOf(
          contract,
          date,
          rosterByKey.get(k),
          leave.has(k),
          businessToday,
          exemptByKey.get(k)?.exempt === true,
        ),
      })
    }
  }

  // One subject per work day, in one statement: the record's placement where there is one.
  const evaluatedDays = options.unassessedDayGapsOnly
    ? days.filter(
        (day) =>
          day.status === 'work' &&
          (records.get(key(day.contract.id, day.date))?.payable_seconds ?? 0) <= 0,
      )
    : days
  const workDays = evaluatedDays.filter((day) => day.status === 'work')
  const subjectKeys: ContractSubjectKey[] = workDays.map((day) => {
    const record = records.get(key(day.contract.id, day.date))
    return {
      employmentContractId: day.contract.id,
      date: day.date,
      placement: record
        ? { siteId: record.site_id, departmentId: record.department_id, workPackageId: record.work_package_id }
        : undefined,
    }
  })
  const subjects = await contractSubjects(queryable(), subjectKeys)
  const subjectByKey = new Map<string, TargetingSubject>()
  workDays.forEach((day, index) => {
    const subject = subjects[index]
    if (subject) subjectByKey.set(key(day.contract.id, day.date), subject)
  })

  const policyFor = policyResolver()
  const facts: AttendanceDayFact[] = []
  for (const day of evaluatedDays) {
    const k = key(day.contract.id, day.date)
    const base: AttendanceDayFact = {
      employment_contract_id: day.contract.id,
      date: day.date,
      status: day.status === 'work' ? 'not_assessed' : day.status,
      absence_rule_id: null,
      pending_reasons: [],
      lateness: null,
      lateness_not_assessed: null,
      // PD-673 §12.3b — `null` on a day that is not leave, so the SS day count can tell
      // «unpaid leave» from «not leave» instead of re-deriving the leave type.
      leave_paid: leave.get(k)?.paid ?? null,
    }
    if (day.status !== 'work') {
      facts.push(base)
      continue
    }
    const subject = subjectByKey.get(k)
    if (!subject) {
      facts.push(base)
      continue
    }

    const record = records.get(k)
    if (record && record.payable_seconds > 0) {
      facts.push({ ...base, status: 'present', ...(await latenessOf(subject, record, shifts.get(k), policyFor)) })
      continue
    }

    // Unattended: no record, or zero hours only — never attendance (G4).
    const absencePolicy = await policyFor('absence_policy', subject)
    const reasons = holding.get(key(day.contract.person_id, day.date)) ?? []
    if (!absencePolicy || !absencePolicy.enabled) {
      facts.push({ ...base, pending_reasons: reasons })
      continue
    }
    const { incomplete_day } = absencePolicyParameters.parse(absencePolicy.resolution.parameters)
    facts.push({
      ...base,
      status: reasons.length > 0 && incomplete_day === 'pending' ? 'pending' : 'absent',
      absence_rule_id: absencePolicy.resolution.rule.id,
      pending_reasons: reasons,
    })
  }
  return facts
}

/** A set of day facts, counted — the shape T-4's strips and root carry. */
export function summariseAttendanceDays(facts: readonly AttendanceDayFact[]): AttendanceMonthSummary {
  const summary = {
    present_days: 0,
    absent_days: 0,
    pending_days: 0,
    not_assessed_days: 0,
    late_days: 0,
    late_seconds: 0,
    lateness_not_assessed_days: 0,
    absent_dates: [] as string[],
    pending_dates: [] as string[],
  }
  for (const fact of facts) {
    if (fact.status === 'present') {
      summary.present_days += 1
      if (fact.lateness && fact.lateness.counted_seconds > 0) {
        summary.late_days += 1
        summary.late_seconds += fact.lateness.counted_seconds
      }
      if (fact.lateness_not_assessed !== null) summary.lateness_not_assessed_days += 1
    } else if (fact.status === 'absent') {
      summary.absent_days += 1
      summary.absent_dates.push(fact.date)
    } else if (fact.status === 'pending') {
      summary.pending_days += 1
      summary.pending_dates.push(fact.date)
    } else if (fact.status === 'not_assessed') {
      summary.not_assessed_days += 1
    }
  }
  summary.absent_dates.sort()
  summary.pending_dates.sort()
  return summary
}

/** Σ of several summaries (the person's root over its contracts). */
export function sumAttendanceSummaries(summaries: readonly AttendanceMonthSummary[]): AttendanceMonthSummary {
  const dates = (pick: (s: AttendanceMonthSummary) => readonly string[]) =>
    [...new Set(summaries.flatMap(pick))].toSorted()
  return {
    present_days: summaries.reduce((n, s) => n + s.present_days, 0),
    absent_days: summaries.reduce((n, s) => n + s.absent_days, 0),
    pending_days: summaries.reduce((n, s) => n + s.pending_days, 0),
    not_assessed_days: summaries.reduce((n, s) => n + s.not_assessed_days, 0),
    late_days: summaries.reduce((n, s) => n + s.late_days, 0),
    late_seconds: summaries.reduce((n, s) => n + s.late_seconds, 0),
    lateness_not_assessed_days: summaries.reduce((n, s) => n + s.lateness_not_assessed_days, 0),
    absent_dates: dates((s) => s.absent_dates),
    pending_dates: dates((s) => s.pending_dates),
  }
}
