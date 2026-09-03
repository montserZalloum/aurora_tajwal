/**
 * THE WALK (spec §2.4) — the statement `refresh.ts` issues on the caller's transaction.
 *
 * The set-oriented computation itself — read `transition_day_override` first, the covering
 * `pattern_assignment`'s `pattern_day` second, `apply_special_period`'s face precedence
 * third — is `rostering_projection_walk()`, a SQL function defined in migration
 * `0204_refresh_rostering_projection.sql` (spec §7.1: "not a row-by-row loop in TypeScript,
 * and not one query per contract" is why the body is a migration).
 *
 * What lives HERE is the literal `INSERT INTO rostering_projection` text `refresh.ts` hands
 * to `tx.query()`. It has to be that exact statement, issued directly on the transaction the
 * caller passed in — not a call to a stored procedure that hides the INSERT inside itself —
 * for two reasons: 0201's guard trigger fires on the DML statement itself, whichever text
 * produced it, and `invariants/inv-02-refresh-requires-tx.spec.ts`'s "one (contract, period)
 * is ONE STATEMENT" case counts literal `INSERT INTO rostering_projection` text on the
 * `tx.query()` calls it intercepts — a call that reads `SELECT some_function(...)` would
 * not match and would make the refresh look like it wrote nothing at all.
 */

/**
 * `$1` = contract ids (`TEXT[]`), `$2` = periods (`TEXT[]`), `$3` = the absence-reduction
 * map (`JSONB`, `{ [employment_contract_id]: seconds }` — FR-ROS-4, empty until phase 3).
 *
 * `ON CONFLICT ... DO UPDATE` is the "replaced by upsert" 0201's own table comment
 * promises: a re-refresh of an unchanged month is a no-op in effect, and a changed one
 * replaces every column atomically in the same row version — never a DELETE (INV-10) and
 * never a window in which a reader could see one quantity from the old month beside the
 * other from the new one.
 */
export const WALK_INSERT_SQL = `
  INSERT INTO rostering_projection
    (employment_contract_id, period, face, required_seconds, roster_seconds,
     employed_days, breakdown, inputs_hash)
  SELECT employment_contract_id, period, face, required_seconds, roster_seconds,
         employed_days, breakdown, inputs_hash
    FROM rostering_projection_walk($1::text[], $2::text[], $3::jsonb)
  ON CONFLICT (employment_contract_id, period, face) DO UPDATE SET
    required_seconds = EXCLUDED.required_seconds,
    roster_seconds   = EXCLUDED.roster_seconds,
    employed_days    = EXCLUDED.employed_days,
    breakdown        = EXCLUDED.breakdown,
    inputs_hash      = EXCLUDED.inputs_hash,
    computed_at      = now()
`

/** The transaction-local setting 0201's `rostering_projection_only_by_refresh()` demands. */
export const PROJECTION_REFRESH_FLAG = 'tajwal.projection_refresh'

export function setRefreshFlagSql(on: boolean): string {
  return `SELECT set_config('${PROJECTION_REFRESH_FLAG}', '${on ? 'on' : 'off'}', true)`
}

/** Builds the three parameters `WALK_INSERT_SQL` takes, in order. */
export function walkParams(
  contractIds: readonly string[],
  periods: readonly string[],
  absenceReductionSeconds: Readonly<Record<string, number>>,
): [string[], string[], string] {
  return [[...contractIds], [...periods], JSON.stringify(absenceReductionSeconds)]
}
