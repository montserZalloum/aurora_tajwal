import type { Queryable } from './records-support.js'

/**
 * PD-202: no exported rostering read returns a shift WINDOW — `RosterDay`
 * (`operations/rostering/projections/roster-day.ts:40-60`) carries no `shift_type_id` and
 * no clock time, and `rostering/index.ts:306-313` exports nothing else at day grain.
 * `window_start`/`window_end` live on `shift_type` (`0200_rostering.sql:109-110`), reachable
 * only by joining the roster's own pattern day to it — so T08 owns this join, here, as its
 * own file (never `roster-window.ts`, which is P3-T25's `punch_pair.pairing_method` tie-break).
 *
 * Used by `attribution.service.ts` (step 2 — does the window contain `in_at`?) and
 * `payable.service.ts` (grace — is `in_at` within `lateness_grace_minutes` of `window_start`?).
 */
export type ShiftWindow = {
  windowStart: string
  windowEnd: string
  crossesMidnight: boolean
}

/**
 * (contract, entry_date) -> the roster's shift window for that day, via
 * `pattern_assignment` -> `pattern_day` -> `shift_type` — the same three tables
 * `attribution-chain.spec.ts`'s own `rosterWindowOn` reads back by hand. `undefined` when no
 * assignment covers the date at all (PD-137/R-6): step 2 has nothing to read, never a false
 * non-match.
 */
export async function shiftWindowFor(
  tx: Queryable,
  employmentContractId: string,
  entryDate: string,
): Promise<ShiftWindow | undefined> {
  const { rows } = await tx.query<{
    window_start: string
    window_end: string
    crosses_midnight: boolean
  }>(
    `SELECT st.window_start::text, st.window_end::text, st.crosses_midnight
       FROM pattern_assignment pa
       JOIN pattern_day pd
         ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = $2::date
       JOIN shift_type st ON st.id = pd.shift_type_id
      WHERE pa.employment_contract_id = $1
        AND pa.valid_from <= $2::date
        AND (pa.valid_to IS NULL OR $2::date < pa.valid_to)`,
    [employmentContractId, entryDate],
  )
  const row = rows[0]
  if (!row) return undefined
  return { windowStart: row.window_start, windowEnd: row.window_end, crossesMidnight: row.crosses_midnight }
}

/** A roster shift's start on one contract-day: the wall-clock time and the instant it names. */
export type ShiftStart = {
  /** `HH:MM`, Asia/Amman. */
  windowStart: string
  /** The shift start as an ISO instant — the entry date at `windowStart` in Asia/Amman. */
  startsAt: string
}

/**
 * `shiftWindowFor`'s join, set-oriented: every contract-day in `[from, to]` (inclusive) whose
 * roster pattern day carries a shift type, keyed `${contract}|${date}`. The instant is built in
 * SQL against the database's own timezone data — never a hand-rolled UTC+3 offset — so a night
 * shift's start stays on its entry date (BR-5) and an arrival after midnight measures past it.
 * A day with no covering assignment, or a pattern day with no shift (rest), is absent.
 */
export async function shiftStartsFor(
  tx: Queryable,
  employmentContractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, ShiftStart>> {
  const out = new Map<string, ShiftStart>()
  if (employmentContractIds.length === 0) return out
  const { rows } = await tx.query<{
    employment_contract_id: string
    date: string
    window_start: string
    starts_at: Date
  }>(
    `SELECT pa.employment_contract_id, to_char(pd.date, 'YYYY-MM-DD') AS date,
            to_char(st.window_start, 'HH24:MI') AS window_start,
            ((pd.date + st.window_start) AT TIME ZONE 'Asia/Amman') AS starts_at
       FROM pattern_assignment pa
       JOIN pattern_day pd
         ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date BETWEEN $2::date AND $3::date
       JOIN shift_type st ON st.id = pd.shift_type_id
      WHERE pa.employment_contract_id = ANY($1::text[])
        AND pa.valid_from <= pd.date
        AND (pa.valid_to IS NULL OR pd.date < pa.valid_to)`,
    [[...employmentContractIds], from, to],
  )
  for (const row of rows) {
    out.set(`${row.employment_contract_id}|${row.date}`, {
      windowStart: row.window_start,
      startsAt: row.starts_at.toISOString(),
    })
  }
  return out
}

/**
 * Whether `instant`'s Asia/Amman wall-clock time falls inside `window` — computed in SQL,
 * against the database's own timezone data (`AT TIME ZONE 'Asia/Amman'`, the same conversion
 * `punch_pair.crosses_midnight` (`0300:312-316`) uses), never a hand-rolled UTC+3 offset.
 */
export async function instantWithinWindow(
  tx: Queryable,
  window: ShiftWindow,
  instant: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ contains: boolean }>(
    `SELECT CASE WHEN $3
              THEN ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time >= $2::time
                OR  ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time <  $4::time
              ELSE ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time >= $2::time
               AND ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time <  $4::time
            END AS contains`,
    [instant, window.windowStart, window.crossesMidnight, window.windowEnd],
  )
  return rows[0]?.contains ?? false
}

/**
 * spec.md:358's grace predicate, PD-201/PD-202: `instant` is AT OR AFTER `window.windowStart`
 * (S1/F10 — `spec.md:358` and PD-202 both say `≤`, and the row's own PRESENCE is the whole
 * information, PD-201; an arrival exactly on the window start must not be indistinguishable
 * from "no resolvable window at all") and at or before `windowStart + graceMinutes`.
 *
 * TWO GUARDS the wrap needs, both S1/F10: `graceMinutes = 0` collapses `windowStart +
 * graceMinutes` back to `windowStart` itself, which would make the upper bound `>= windowStart`
 * too — true for every instant in the day — so a grace policy that permits `min(0)`
 * (`grace_policy.ts`'s own range) must refuse to grace anyone rather than grace everyone. And
 * `TIME + INTERVAL` wraps modulo 24 h in Postgres: on a night shift (`window_start` say
 * `23:00`) with a real grace window (say 60 minutes), the wrapped upper bound (`00:00`) is
 * BEFORE the lower bound in clock terms, so the un-wrapped `t >= s AND t <= e` is unsatisfiable
 * for every instant on earth — silently gracing nobody who arrives after midnight. The `e <= s`
 * branch below detects that wrap (a property of `start + grace`, never of the shift itself —
 * `instantWithinWindow`'s OWN wrap is keyed on `window.crossesMidnight`, a different fact) and
 * reads it the same way `instantWithinWindow`'s crossing branch does.
 */
export async function instantIsLateWithinGrace(
  tx: Queryable,
  window: ShiftWindow,
  instant: string,
  graceMinutes: number,
): Promise<boolean> {
  const { rows } = await tx.query<{ within: boolean }>(
    `SELECT (
       CASE
         WHEN $3::int = 0 THEN false
         WHEN ($2::time + make_interval(mins => $3::int)) <= $2::time THEN
           ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time >= $2::time
           OR ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time
                <= ($2::time + make_interval(mins => $3::int))
         ELSE
           ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time >= $2::time
           AND ($1::timestamptz AT TIME ZONE 'Asia/Amman')::time
                 <= ($2::time + make_interval(mins => $3::int))
       END
     ) AS within`,
    [instant, window.windowStart, graceMinutes],
  )
  return rows[0]?.within ?? false
}
