import type { DayKind, RosterDaySource as ContractRosterDaySource } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'

/**
 * The roster at DAY grain — `rostering_day()`, migration 0299, behind a TypeScript surface.
 *
 * WHY THIS FILE EXISTS AT ALL. Phase 2 exposes the roster at month grain and nothing finer:
 * `rostering_projection` is (contract, period, face), and the only day-level answer in the
 * system is the `breakdown` array inside it. Phase 3 needs the day four separate times —
 * suggested fill («المقترح», spec §2.10), `out_of_roster` (§1.2), roster-aware pairing
 * (§2.6) and T-13/T-14 (§2.17) — and phase 2's handoff named the danger plainly: without a
 * day-grain read, phase 3 writes «a fourth implementation of the override-first precedence».
 *
 * WHY IT IS NOT ONE. `rostering_day()` is `rostering_projection_walk()` with its breakdown
 * expanded. There is no branch in it to drift: change the precedence in 0204/0207 and this
 * changes with it, because it has no opinion of its own. Carried-forward item 22 is what the
 * alternative looks like once it has happened — `special-period.ts` and 0204's SQL agree
 * branch for branch today and nothing in this repository would notice them parting.
 *
 * NO REFRESH, AND NO CACHE. `read.ts` refreshes `rostering_projection` before it selects,
 * because that table is a stored cache and a reader must not see a month the refresh it
 * asked for has not written. Nothing here is stored: `rostering_day` computes from the base
 * tables on every call, so there is nothing to be stale and nothing to invalidate. That is
 * also why it takes an optional transaction handle rather than demanding one — a trigger
 * calls the SQL function directly, a service reads on the pool, and a caller inside a write
 * transaction passes its own handle so it sees its own uncommitted roster.
 */

/** `coverage_exception` (an approved coverage exception day, 0745) outranks `override`
 *  (the flip's transition day), which outranks `segment` — `rostering_day_overrides()`. */
export type RosterDaySource = ContractRosterDaySource

/**
 * One day of one contract's roster.
 *
 * `source = 'none'` means no assignment segment and no transition-day override covers the
 * date for this contract, and `day_kind` is NULL with it. That is a real answer — «this man
 * has no roster on this date» — and it is NOT a zero: a zero would say the roster demanded
 * nothing, which is what a rest day says.
 */
export type RosterDay = {
  employment_contract_id: string
  /** `yyyy-MM-dd`, Asia/Amman. */
  date: string
  source: RosterDaySource
  day_kind: DayKind | null
  pattern_code: string | null
  pattern_name_ar: string | null
  /** What the day contributed to المطلوب. Zero on a public holiday, by design (INV-22). */
  required_seconds: number
  /** What the pattern demanded, public holidays included (BR-6a). Suggested fill reads this. */
  roster_seconds: number
  /** TRUE only when two crews contributed hours to the day (PD-99). */
  boundary_split: boolean
  special_period: {
    id: string
    name_ar: string
    adjust_kind: string
    adjust_value: string
    face: 'payroll' | 'billing'
  } | null
}

type Runner = Pick<Tx, 'query'>

function runner(tx?: Tx): Runner {
  return tx ?? appPool()
}

const DAYS_SQL = `
  SELECT d.employment_contract_id,
         to_char(d.date, 'YYYY-MM-DD') AS date,
         d.source,
         d.day_kind,
         d.pattern_code,
         CASE
           WHEN d.source = 'override' THEN incoming_pattern.name_ar
           WHEN d.source IN ('segment', 'coverage_exception') THEN segment_pattern.name_ar
           ELSE NULL
         END AS pattern_name_ar,
         d.required_seconds,
         d.roster_seconds,
         d.boundary_split,
         d.special_period
    FROM rostering_day($1::text[], $2::date, $3::date, $4::text) d
    LEFT JOIN transition_day_override tdo
      ON tdo.employment_contract_id = d.employment_contract_id
     AND tdo.date = d.date
     AND d.source = 'override'
    LEFT JOIN roster_pattern incoming_pattern ON incoming_pattern.id = tdo.incoming_pattern_id
    LEFT JOIN pattern_assignment segment_assignment
      ON segment_assignment.employment_contract_id = d.employment_contract_id
     AND segment_assignment.valid_from <= d.date
     AND (segment_assignment.valid_to IS NULL OR d.date < segment_assignment.valid_to)
     AND d.source IN ('segment', 'coverage_exception')
    LEFT JOIN roster_pattern segment_pattern ON segment_pattern.id = segment_assignment.roster_pattern_id
   ORDER BY d.employment_contract_id, d.date
`

/**
 * Every roster day of every named contract in `[from, to]`, inclusive of both ends.
 *
 * INCLUSIVE, unlike every dated RANGE in this schema, and deliberately so: this is not a
 * validity window, it is «the days I am asking about», and a caller asking for one day
 * passes the same date twice. `0299`'s own `BETWEEN` is the same reading.
 *
 * A contract with no roster in the range yields NO ROWS for those dates rather than rows
 * with zeroes — the caller distinguishes «not rostered» from «rostered for nothing», which
 * is the whole of `out_of_roster`.
 */
export async function rosterDays(
  contractIds: readonly string[],
  from: string,
  to: string,
  face: 'payroll' | 'billing' = 'payroll',
  tx?: Tx,
): Promise<RosterDay[]> {
  if (contractIds.length === 0) return []
  const { rows } = await runner(tx).query<RosterDay>(DAYS_SQL, [[...contractIds], from, to, face])
  return rows
}

/** One contract, one day. A convenience over `rosterDays`, not a second query shape. */
export async function rosterDay(
  contractId: string,
  date: string,
  face: 'payroll' | 'billing' = 'payroll',
  tx?: Tx,
): Promise<RosterDay | null> {
  const rows = await rosterDays([contractId], date, date, face, tx)
  return rows[0] ?? null
}

/**
 * FR-ATT-6 / spec §1.2: TRUE when no `work` day of this contract's roster covers this date.
 *
 * A rest day, a public holiday, or a date with no assignment at all — all three are out of
 * roster, and the record captured on one is EVIDENCE until a supervisor accepts it. Reads
 * the same SQL function `attendance_record`'s trigger does (0301), so the flag a service
 * computes and the flag the database stores cannot disagree.
 */
export async function isOutOfRoster(contractId: string, date: string, tx?: Tx): Promise<boolean> {
  const { rows } = await runner(tx).query<{ out_of_roster: boolean }>(
    `SELECT rostering_out_of_roster($1, $2::date) AS out_of_roster`,
    [contractId, date],
  )
  return rows[0]?.out_of_roster ?? true
}

/**
 * «المقترح» (§2.10, requirements §3.2): what the roster says this contract's day is.
 *
 * A 12-hour worker gets 12 and an 8-hour worker 8 — never «8 because that is a working
 * day». NULL on a rest day or a public holiday, so that «no suggestion» and «suggested
 * zero» stay different answers: T-1's `Ctrl+D` fills nothing on a rest day, and a supervisor
 * who wants a zero there types one and it is recorded as a zero (INV-7).
 *
 * Reads `roster_seconds`, not `required_seconds`, because a public holiday leaves المطلوب
 * while the pattern still demanded the day — and a suggestion is about the SHIFT.
 */
export async function suggestedSeconds(
  contractId: string,
  date: string,
  tx?: Tx,
): Promise<number | null> {
  const { rows } = await runner(tx).query<{ seconds: number | null }>(
    `SELECT rostering_suggested_seconds($1, $2::date) AS seconds`,
    [contractId, date],
  )
  return rows[0]?.seconds ?? null
}

/**
 * Suggested fill for a whole cohort on one date — what T-2, T-3 and T-10's slice need.
 *
 * One call over the set rather than N calls: `POST /attendance/suggest` is a department-day
 * and a department is 40 to 456 contracts, and the walk is set-oriented (phase 2 measured
 * 456 contracts × a month at 673 ms). Contracts with no `work` day on the date are ABSENT
 * from the result, not present with a zero.
 */
export async function suggestedSecondsFor(
  contractIds: readonly string[],
  date: string,
  tx?: Tx,
): Promise<Map<string, number>> {
  const days = await rosterDays(contractIds, date, date, 'payroll', tx)
  const out = new Map<string, number>()
  for (const day of days) {
    if (day.day_kind === 'work') out.set(day.employment_contract_id, day.roster_seconds)
  }
  return out
}
