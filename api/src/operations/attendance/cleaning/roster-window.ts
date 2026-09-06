import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is open, the app pool otherwise. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

export type RosterWindow = { windowEnd: string; crossesMidnight: boolean } | null

/**
 * The roster's expected out-time for (person, date) — §2.6's `roster_window` disambiguation,
 * and c6's "with the roster's suggested out-time" on the queue item's evidence.
 *
 * `rosterDay()` (operations/rostering/index.ts) does not carry the shift window, so this
 * reads `shift_type.window_end` directly through `pattern_assignment` → `pattern_day` →
 * `shift_type` — the same join `c6-same-state-same-outcome.spec.ts:196-215` already proves
 * green. `pattern_assignment.person_id` is queried directly (it carries the column, not only
 * `employment_contract_id`), so no contract lookup is needed at pairing time, when a punch's
 * attribution (station C) has not run yet.
 *
 * `null` when no segment covers the date — the evidence still carries the key, with a null
 * value, never an absent one (c6 asserts the two witnesses' evidence key sets are identical).
 */
export async function rosterWindowEndFor(personId: string, date: string): Promise<RosterWindow> {
  const { rows } = await queryable().query<{ window_end: string; crosses_midnight: boolean }>(
    `SELECT st.window_end::text AS window_end, st.crosses_midnight
       FROM pattern_assignment pa
       JOIN pattern_day pd
         ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = $2::date
       JOIN shift_type st ON st.id = pd.shift_type_id
      WHERE pa.person_id = $1
        AND $2::date >= pa.valid_from
        AND (pa.valid_to IS NULL OR $2::date < pa.valid_to)
      LIMIT 1`,
    [personId, date],
  )
  const row = rows[0]
  return row ? { windowEnd: row.window_end, crossesMidnight: row.crosses_midnight } : null
}
