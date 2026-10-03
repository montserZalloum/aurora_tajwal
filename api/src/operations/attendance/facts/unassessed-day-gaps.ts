import type { Pool } from 'pg'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { today } from '../../../platform/time.js'
import { attendanceDayFacts } from './day-facts.js'
import { fixedPayExemptVerdicts } from './fixed-pay-exempt.js'

/**
 * THE UNASSESSED-DAY GAP (PD-673 R10, study §12.3d and the 3 Oct owner ruling 2 — «loud
 * refusal, never a silent drop»).
 *
 * ## WHY THIS EXISTS AT ALL
 * `classification_coverage_gaps` (0408) answers one question: «does a RECORD lack a live
 * `day_classification` row?». Before the cut-over that question covered every billable day,
 * because a day the person did not attend still got a typed-zero record and that record
 * needed a classification like any other. After it, R10 deletes the row: `absent`, `leave`,
 * `rest`, `public_holiday` and `exempt` are DAY STATES, not attendance. A record-keyed gap
 * function is therefore structurally blind to the exact case that now matters — a rostered
 * work day with NO record whose fate is still undecided.
 *
 * Without this, that day is invisible to both money surfaces. Payroll and billing would read
 * no record, find no gap, and price the period as if the day simply did not exist. That is the
 * SILENT DROP the owner ruled out.
 *
 * ## WHAT IS AND IS NOT A GAP
 * The predicate is `attendanceDayFacts`' own, not a second reading of it (that is the whole
 * reason this calls the facts rather than joining tables — see «WHY TS, NOT SQL»):
 *   · `pending`      — a work day with no attendance, held by an absence policy whose
 *                      `incomplete_day` is `pending`;
 *   · `not_assessed` — a work day with no attendance and NO enabled absence policy to
 *                      resolve it (or no target to resolve one for).
 * Both mean «nobody has decided what this day was». Neither means a decision was made.
 *
 * NOT gaps, each for a reason:
 *   · `present`  — a record exists, so the record-keyed half already covers it.
 *   · `absent`   — RESOLVED by the absence policy. The policy IS the decision.
 *   · `leave`, `rest`, `public_holiday`, `not_employed` — not work days; the roster never
 *     asked for attendance, so nothing is undecided (owner ruling 3: a fixed-pay exempt
 *     contract is handled by R13, never as a missing-record exception).
 *   · a FIXED-PAY EXEMPT contract-day — R13 owns it. Its pay never comes from IN/OUT and it
 *     has no records by design (R9/D4), so every one of its work days would be a permanent,
 *     unresolvable gap. Filtering on the DATED predicate per contract-day is what keeps the
 *     gate honest instead of making exempt contracts permanently unbillable.
 *
 * ## FINISHED DAYS ONLY
 * A day that has not ended cannot be undecided — nobody is late yet. Gapping today would
 * refuse every run started in the morning over a day that is still running, and gapping a
 * future rostered day would refuse runs over periods not yet worked. Only dates strictly
 * before the business date are read, so the gate is a statement about finished days.
 *
 * ## WHY TS, NOT SQL
 * 0408's function is SQL, and the honest answer is that this gap CANNOT be mirrored there
 * cheaply. Deciding `pending`/`not_assessed` needs the RESOLVED `absence_policy` for a
 * targeting subject (with its `incomplete_day` parameter) plus the open hold items — that is
 * `attendanceDayFacts`, which is TypeScript over the rules engine. Deciding exemptness needs
 * `fingerprint_exempt_policy` RESOLVED ON THAT DATE, which is `fixedPayExemptVerdicts`, also
 * TypeScript. Reproducing both as SQL would be a third, frozen copy of two rules engines —
 * the exact failure mode the dependency law prevents. So the gap is computed here, from the
 * same two functions every other reader uses, and 0408's SQL keeps its one job.
 */

type Queryable = Pick<Pool, 'query'>

/**
 * The `(contract, day)` identity a gap is keyed by. One definition, so the fact and the record
 * side of the comparison below cannot disagree about which day is which.
 */
const dayKey = (contractId: string, date: string): string => `${contractId}|${date}`

/** Why a finished day is undecided. Mirrors day-facts' own status vocabulary. */
export type UnassessedDayState = 'pending' | 'not_assessed'

export type UnassessedDayGap = {
  employment_contract_id: string
  person_name_ar: string | null
  job_no: string | null
  /** `yyyy-MM-DD`. */
  date: string
  state: UnassessedDayState
  /**
   * `true` when the day-facts read found a hold reason on the day — `pending` means an
   * absence policy is holding it, so the recovery is «resolve the day», not «record
   * attendance». The two states get different instructions in the refusal message.
   */
  hasHold: boolean
}

export type UnassessedDayGapQuery = {
  legalEntityId: string
  contractIds: readonly string[]
  /** Inclusive, `yyyy-MM-DD`. */
  from: string
  /** Inclusive, `yyyy-MM-DD`. */
  to: string
}

/**
 * The unassessed days in `[from, to]` for these contracts, contract then date.
 *
 * A GATE-SHAPED reader: it is called with the population the run has ALREADY narrowed to its
 * own scope and it never widens it. `q` is the caller's own transaction where one is open, so
 * the names below join the same snapshot the gate is deciding on.
 */
export async function readUnassessedDayGaps(
  q: Queryable,
  ctx: ScopeContext,
  input: UnassessedDayGapQuery,
): Promise<UnassessedDayGap[]> {
  // ONE SNAPSHOT, and `q` is not the reader that matters. `attendanceDayFacts` and
  // `fixedPayExemptVerdicts` read through their own `queryable()`, which is `currentTx() ??
  // appPool()` — and both consumers call this INSIDE their transaction, so `currentTx()` IS
  // the run's transaction and the facts, the exempt verdicts and `q` below are the same
  // snapshot. A record written earlier in the same run transaction is therefore visible here,
  // which is what makes the comparison against `attendance_record` below safe. Threading `q`
  // deeper would buy nothing: those two functions take no pool, and adding one to satisfy a
  // symmetry that already holds would be a wider change than the problem.
  const contractIds = [...new Set(input.contractIds)]
  if (contractIds.length === 0) return []

  // FINISHED DAYS ONLY — a day that has not ended is not undecided.
  const yesterday = shiftDate(today(), -1)
  const to = input.to < yesterday ? input.to : yesterday
  if (to < input.from) return []

  // R13 — a fixed-pay exempt contract-day is never a gap. The predicate is DATED, so a policy
  // that changes mid-period leaves the other dates attendance-based and still read as facts.
  const verdicts = await fixedPayExemptVerdicts(contractIds, input.from, to)
  const dates = dateRange(input.from, to)
  const attendanceBased = contractIds.filter((id) =>
    dates.some((date) => verdicts.get(`${id}|${date}`)?.exempt !== true),
  )
  if (attendanceBased.length === 0) return []

  const facts = await attendanceDayFacts(ctx, {
    employmentContractIds: attendanceBased,
    from: input.from,
    to,
  })

  // «HAS A RECORD» IS NOT A GAP — THE RULE IS STRICTLY «NO RECORD» (PD-673 R10, reduced days).
  //
  // `attendanceDayFacts` answers «present» only for `payable_seconds > 0`, so a day that HAS a
  // record whose payable is 0 falls through its absence-policy branch and reads `not_assessed`
  // or `pending` — which is CORRECT for what that function is asked (did the person attend? no).
  // It is the WRONG ANSWER for this gate. Two shapes land there, and neither is an undecided
  // day:
  //   · the REDUCED DAY of R10 — segments exist and an approved adjustment
  //     (`approved_reduction`, PD-648) brings the payable to 0. The day happened, was
  //     approved, and is priced from its classification;
  //   · a device day whose payable is 0 for a rule reason.
  // Both are records, so both are already inside the record-keyed half's population: if their
  // `day_classification` is missing or stale, 0408's function says so, and that is the gap the
  // operator must fix. Gapping them here as well would DOUBLE-REPORT one day as two unrelated
  // problems and, worse, would hold a run on a day that is already accounted for.
  //
  // SHELLS COUNT AS A RECORD, deliberately. `voided_by_reattribution` (PD-619) is a record
  // whose totals were re-attributed to the SURVIVOR on the same person-day, so the day is not an
  // undecided day state; and 0408's function reads `attendance_record` WITHOUT filtering shells,
  // so filtering them here would open a blind spot where a shell exists, its classification does
  // not, and neither half reports anything. Symmetry with the record-keyed half is the
  // invariant: a contract-day with a row is that half's business, never this one's.
  const { rows: recordedRows } = await q.query<{ employment_contract_id: string; entry_date: string }>(
    `SELECT DISTINCT ar.employment_contract_id, ar.entry_date::text AS entry_date
       FROM attendance_record ar
      WHERE ar.employment_contract_id = ANY($1::text[])
        AND ar.entry_date BETWEEN $2::date AND $3::date
        AND ar.employment_contract_id IS NOT NULL`,
    [attendanceBased, input.from, to],
  )
  const recorded = new Set(recordedRows.map((row) => dayKey(row.employment_contract_id, row.entry_date)))

  const gaps: UnassessedDayGap[] = []
  for (const fact of facts) {
    if (fact.status !== 'pending' && fact.status !== 'not_assessed') continue
    if (verdicts.get(`${fact.employment_contract_id}|${fact.date}`)?.exempt === true) continue
    if (recorded.has(dayKey(fact.employment_contract_id, fact.date))) continue
    gaps.push({
      employment_contract_id: fact.employment_contract_id,
      person_name_ar: null,
      job_no: null,
      date: fact.date,
      state: fact.status,
      hasHold: fact.pending_reasons.length > 0,
    })
  }
  if (gaps.length === 0) return []

  // One read for the names, so a 200-gap refusal is not 200 reads. Re-scoped by legal entity:
  // the refusal names people, and a person only crosses this boundary through a contract of
  // the caller's own entity.
  const { rows } = await q.query<{
    employment_contract_id: string
    person_name_ar: string | null
    job_no: string | null
  }>(
    `SELECT ec.id AS employment_contract_id,
            p.name_ar AS person_name_ar,
            p.master_job_number AS job_no
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.legal_entity_id = $1
        AND ec.id = ANY($2::text[])`,
    [input.legalEntityId, attendanceBased],
  )
  const byContract = new Map(rows.map((row) => [row.employment_contract_id, row]))
  for (const gap of gaps) {
    const person = byContract.get(gap.employment_contract_id)
    gap.person_name_ar = person?.person_name_ar ?? null
    gap.job_no = person?.job_no ?? null
  }
  return gaps.sort(
    (a, b) =>
      a.employment_contract_id.localeCompare(b.employment_contract_id) || a.date.localeCompare(b.date),
  )
}

/**
 * The `ScopeContext` a GATE reader needs, which is one legal entity and nothing more.
 *
 * `attendanceDayFacts` uses the context to scope its reads (`scopedByLegalEntity`), not to
 * authorise a user: a gate has already been decided upstream by the run that calls it, and
 * the population it passes is that run's OWN contracts. Building the entity scope here, once,
 * is what keeps the payroll halt and the billing refusal reading the same rows — and keeps
 * both from inventing their own wider context. The same shape is used by payroll's
 * `ssDayCount`, so there is one convention rather than two.
 */
export function legalEntityGateScope(legalEntityId: string, asOf: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'attendance-day-gap-gate',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

/**
 * The operator-facing Arabic for ONE unassessed day: who, when, and the two things that can
 * be done about it. Shared by both money surfaces so the payroll halt and the billing refusal
 * cannot drift into two different instructions for the same day.
 */
export function unassessedDayMessageAr(gap: {
  person_name_ar: string | null
  job_no: string | null
  date: string
  state: UnassessedDayState
}): string {
  const who = gap.person_name_ar ?? (gap.job_no ? `الموظف رقم ${gap.job_no}` : 'أحد الموظفين')
  const what =
    gap.state === 'pending'
      ? 'يوم دوام لم يُحسم بعد: سجّل الحضور أو احسم اليوم من سياسة الغياب'
      : 'يوم دوام بلا حضور وبلا سياسة غياب تساويه: سجّل الحضور أو فعّل سياسة الغياب ثم أعد الحساب'
  return `${who} بتاريخ ${gap.date}: ${what}`
}

function dateRange(from: string, to: string): string[] {
  const dates: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  const start = Date.parse(`${from}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return dates
  for (let at = start; at <= end; at += 86_400_000) {
    dates.push(new Date(at).toISOString().slice(0, 10))
  }
  return dates
}

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}
