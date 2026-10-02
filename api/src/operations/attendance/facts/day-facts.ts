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
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { createResolver, type Resolution } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { rosterDays, type RosterDay } from '../../rostering/index.js'
import { scopedByLegalEntity } from '../grid/grid-support.js'
import { shiftStartsFor, type ShiftStart } from '../records/shift-window.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'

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
            MIN(COALESCE(pp.in_at, ar.manual_in_at)) OVER w                 AS first_in_at,
            ar.site_id, ar.department_id, ar.work_package_id,
            ROW_NUMBER() OVER (PARTITION BY ar.employment_contract_id, ar.entry_date
                               ORDER BY COALESCE(pp.in_at, ar.manual_in_at) NULLS LAST, ar.id) AS n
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
 * Approved leave by contract-day. `leave_request` is the payroll module's table, read here
 * by SQL and never by import (CONVENTIONS §1 forbids the import; `rostering/holiday-impact.ts`
 * reads `payslip` the same way): an approved leave day is a fact about the day, not a price.
 */
async function loadLeaveDays(contractIds: readonly string[], from: string, to: string): Promise<Set<string>> {
  const { rows } = await queryable().query<{ employment_contract_id: string; date: string }>(
    `SELECT lr.employment_contract_id, to_char(d::date, 'YYYY-MM-DD') AS date
       FROM leave_request lr
       CROSS JOIN LATERAL generate_series(GREATEST(lr.from_date, $2::date), LEAST(lr.to_date, $3::date),
                                          INTERVAL '1 day') d
      WHERE lr.employment_contract_id = ANY($1::text[])
        AND lr.status = 'approved'
        AND lr.from_date <= $3::date AND lr.to_date >= $2::date`,
    [[...contractIds], from, to],
  )
  return new Set(rows.map((row) => key(row.employment_contract_id, row.date)))
}

/** Unresolved presence-holding review items by person-day. */
async function loadHoldingItems(
  personIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, QueueKind[]>> {
  const { rows } = await queryable().query<{ person_id: string; date: string; kind: QueueKind }>(
    `SELECT pe.person_id, to_char(pe.entry_date_provisional, 'YYYY-MM-DD') AS date, q.kind
       FROM review_queue_item q
       JOIN punch_event pe ON pe.id = q.subject_ref ->> 'punch_event_id'
      WHERE q.kind = ANY($4::text[])
        AND q.status <> 'resolved'
        AND pe.person_id = ANY($1::text[])
        AND pe.entry_date_provisional BETWEEN $2::date AND $3::date
     UNION
     SELECT q.subject_ref ->> 'person_id', q.subject_ref ->> 'entry_date', q.kind
       FROM review_queue_item q
      WHERE q.kind = ANY($4::text[])
        AND q.status <> 'resolved'
        AND q.subject_ref ->> 'person_id' = ANY($1::text[])
        AND (q.subject_ref ->> 'entry_date')::date BETWEEN $2::date AND $3::date`,
    [[...personIds], from, to, [...PRESENCE_HOLDING_KINDS]],
  )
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
  const resolver = createResolver()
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

/** The domain's status order for a day before any policy is consulted; `work` needs one. */
function statusOf(
  contract: ContractRow,
  date: string,
  roster: RosterDay | undefined,
  onLeave: boolean,
  businessToday: string,
): AttendanceDayStatus | 'work' {
  if (date < contract.effective_from || (contract.effective_to !== null && date >= contract.effective_to)) {
    return 'not_employed'
  }
  if (!roster || roster.source === 'none' || roster.day_kind === null) return 'not_rostered'
  if (roster.day_kind === 'public_holiday') return 'public_holiday'
  if (roster.day_kind === 'rest') return 'rest'
  if (onLeave) return 'leave'
  if (contract.fingerprint_exempt) return 'exempt'
  if (date >= businessToday) return 'upcoming'
  return 'work'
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
  if (query.employmentContractIds.length === 0) return []
  const contracts = await loadContracts(ctx, query.employmentContractIds)
  if (contracts.length === 0) return []
  const contractIds = contracts.map((contract) => contract.id).toSorted()
  const { from, to } = query

  const [roster, records, leave, holding, shifts] = await Promise.all([
    rosterDays(contractIds, from, to, 'payroll', currentTx()),
    loadRecordDays(contractIds, from, to),
    loadLeaveDays(contractIds, from, to),
    loadHoldingItems([...new Set(contracts.map((contract) => contract.person_id))], from, to),
    shiftStartsFor(queryable(), contractIds, from, to),
  ])
  const rosterByKey = new Map(roster.map((day) => [key(day.employment_contract_id, day.date), day]))
  const businessToday = today()
  const dates = eachDate(from, to)

  // First pass: the domain's order. Only a rostered work day that is over needs a policy.
  type Pending = { contract: ContractRow; date: string; status: AttendanceDayStatus | 'work' }
  const days: Pending[] = []
  for (const contract of contracts.toSorted((a, b) => a.id.localeCompare(b.id))) {
    for (const date of dates) {
      const k = key(contract.id, date)
      days.push({ contract, date, status: statusOf(contract, date, rosterByKey.get(k), leave.has(k), businessToday) })
    }
  }

  // One subject per work day, in one statement: the record's placement where there is one.
  const workDays = days.filter((day) => day.status === 'work')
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
  for (const day of days) {
    const k = key(day.contract.id, day.date)
    const base: AttendanceDayFact = {
      employment_contract_id: day.contract.id,
      date: day.date,
      status: day.status === 'work' ? 'not_assessed' : day.status,
      absence_rule_id: null,
      pending_reasons: [],
      lateness: null,
      lateness_not_assessed: null,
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
