import type { Tx } from '../../../platform/db/tx.js'
import type { RefreshScope } from '../index.js'
import { refreshProjection } from './refresh.js'

/**
 * WHO IS DRAINING (0298, PD-117). The queue is a fan-out from phase 3 on:
 * `attendance_record.out_of_roster` goes stale on exactly the (contract, period) pairs the
 * five enqueue triggers already write, and phase 4's classification will be the third
 * reader. 0205's single `consumed_at` could only serve one of them — whichever drained
 * first hid the row from the others, silently, because a stale projection and a stale
 * `out_of_roster` fail in different places weeks apart.
 *
 * So «outstanding» is now outstanding FOR A CONSUMER, and the two halves below are exported
 * on purpose: the attendance module drains the same queue for its own consumer and does
 * something entirely different with the pairs. Its drain is not a projection refresh, so it
 * cannot reuse `drainRefreshQueue` — but it must not reimplement the anti-join either.
 */
export const REFRESH_CONSUMERS = {
  rosteringProjection: 'rostering_projection',
  attendanceOutOfRoster: 'attendance_out_of_roster',
} as const
export type RefreshConsumer = (typeof REFRESH_CONSUMERS)[keyof typeof REFRESH_CONSUMERS]

export type RefreshPair = { employment_contract_id: string; period: string }

/**
 * The (contract, period) pairs this consumer has not yet finished with.
 *
 * An ANTI-JOIN against `rostering_refresh_consumption`, not a flag on the queue row: the
 * queue row is one fact («this pair got dirty») and how many readers have dealt with it is
 * a different fact with a different cardinality. `rostering_refresh_consumer` is a registry
 * with a foreign key, so a typo in a consumer name is an error at the first drain rather
 * than a consumer that appears to have nothing outstanding forever.
 */
export async function outstandingRefreshPairs(
  tx: Tx,
  consumer: RefreshConsumer,
): Promise<RefreshPair[]> {
  const { rows } = await tx.query<RefreshPair>(
    `SELECT q.employment_contract_id, q.period
       FROM rostering_projection_refresh_queue q
      WHERE NOT EXISTS (
              SELECT 1
                FROM rostering_refresh_consumption c
               WHERE c.employment_contract_id = q.employment_contract_id
                 AND c.period = q.period
                 AND c.consumer = $1
            )`,
    [consumer],
  )
  return rows
}

/**
 * Records that this consumer is finished with exactly these pairs.
 *
 * `ON CONFLICT DO NOTHING` rather than an upsert: a second mark is not new information, and
 * the FIRST `consumed_at` is the one somebody debugging a stale number wants to read. Still
 * a status row and never a DELETE — the app role has no DELETE grant anywhere (INV-10).
 */
export async function markRefreshConsumed(
  tx: Tx,
  consumer: RefreshConsumer,
  pairs: readonly RefreshPair[],
): Promise<void> {
  if (pairs.length === 0) return
  await tx.query(
    `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
     ON CONFLICT DO NOTHING`,
    [
      pairs.map((pair) => pair.employment_contract_id),
      pairs.map((pair) => pair.period),
      pairs.map(() => consumer),
    ],
  )
}

/**
 * `drainRefreshQueue(tx)` — spec §2.4's «the interactive path awaits it», in full. P2-T09b.
 *
 * Migration 0201 ships `rostering_projection_refresh_queue` and five statement-level AFTER
 * triggers that enqueue `(employment_contract_id, period)` on writes to `pattern_assignment`,
 * `transition_day_override`, `pattern_day` and `special_period_adjustment` — the queue is
 * for "everything else" (0201's own comment: a holiday inserted in January that moves 240
 * people's August), because until now NOTHING drained it inside the request that dirtied
 * the roster. A request that changed what a day demands returned `200` with the stored
 * projection still holding the old number, and the row only moved when somebody happened to
 * `GET` the endpoint later — «a stale number waiting for a payroll run».
 *
 * ONE HELPER, CALLED FROM N PLACES. Reads every OUTSTANDING `(contract, period)` pair, calls
 * `refreshRosteringProjection(tx, …)` (P2-T09) for that set, then marks exactly the rows it
 * read as consumed — all on the SAME `tx`, so a rollback of the write that dirtied the queue
 * rolls back its refresh AND leaves its rows outstanding for the next attempt, and this is a
 * NO-OP (one cheap indexed `SELECT`, nothing else) once nothing is left outstanding.
 *
 * "CONSUMED", NOT "DELETED" (migration `0205_refresh_queue_consumed.sql`, and per CONSUMER
 * from `0298_rostering_refresh_consumers.sql` — see WHO IS DRAINING below; orchestrator's
 * call after this file's own first-version finding). The first version of this function
 * tried to `DELETE` the rows it read and could not: the API connects as `tajwal_app`
 * (`platform/db/pool.ts#appPool`), and migration `0002_roles_and_grants.sql` (INV-10, "no
 * hard delete") gives that role `SELECT, INSERT, UPDATE, REFERENCES` on every table and
 * never `DELETE`, deliberately and blanket, with no per-table exception written for this
 * queue. Two ways around that were considered and both rejected: a `DELETE` grant would
 * have widened INV-10 to fit this one table, and a `SECURITY DEFINER` sweep function is a
 * shape `0108_price_list_item_lifecycle.sql`'s own header already tried once, for a
 * different table, and rejected IN WRITING for routing around INV-10 through "the gap
 * between what the invariant MEANS... and what its test happens to MEASURE." CONVENTIONS §3
 * names the actual answer — "No hard delete... archival is a status column" — so 0205 adds
 * `consumed_at TIMESTAMPTZ` (nullable, `NULL` = outstanding) plus a partial index on
 * `(enqueued_at) WHERE consumed_at IS NULL`, and this file reads/writes it with the
 * `UPDATE` grant the app role already held. It is also the better design, not merely the
 * permitted one: a served row stays on file as evidence a refresh was asked for and
 * delivered, which is exactly what someone debugging a stale المطلوب in phase 5 wants to
 * find, and which a `DELETE` would have thrown away.
 *
 * READS EVERY OUTSTANDING PAIR, NOT JUST "THIS TRANSACTION'S OWN ROWS" — tried, and
 * reverted, before 0205 existed; the reasoning still applies and is kept here because a
 * future "optimisation" will want to try the same shortcut:
 *
 *   Every enqueue trigger inserts with `ON CONFLICT (employment_contract_id, period) DO
 *   NOTHING` (0201). That means a row's `enqueued_at` and `reason` are frozen at whichever
 *   write FIRST dirtied that pair — a SECOND, later write to the SAME pair leaves NO trace
 *   at the row level: no new row, no updated timestamp, no updated reason (0205's
 *   `consumed_at` does not change this — `ON CONFLICT DO NOTHING` still fires and still
 *   touches nothing on a pair that is outstanding-but-not-yet-consumed). So any filter built
 *   from a row's own metadata ("only rows newer than my transaction's start", "only rows
 *   whose reason matches what I could have caused") cannot tell "a pair I am re-dirtying,
 *   that happens to already be queued from earlier" apart from "a pair that has nothing to
 *   do with me" — both look like "a pre-existing row I did not just insert." And the FIRST
 *   case is not an edge case here: `test/gates/p2/holiday-change-…`'s own `beforeEach` seeds
 *   a `pattern_assignment` for `world.contractId` covering July BEFORE the test's `POST
 *   /api/holidays` runs, which the assignment's own enqueue trigger already queued — so the
 *   holiday's `pattern_day` update hits that same `ON CONFLICT DO NOTHING` and a "my
 *   transaction only" drain finds nothing and fails the gate this task exists to turn green
 *   ("refreshed the projection itself — nobody called the refresh by hand"). A
 *   transaction-scoped drain is not a smaller correct answer; it is a different, wrong one
 *   that happens to pass the cases that never share a pair across two writes.
 *
 *   So this reads and refreshes EVERY outstanding pair, unconditionally — never scoped to
 *   "mine." `refreshProjection` is a pure recompute, never incremental, so re-refreshing a
 *   pair someone else already enqueued is wasteful, never wrong, and 0205's `consumed_at` is
 *   what keeps that waste bounded now: a row is read and marked at most once across its
 *   whole life, so the backlog this file's first version measured at ~11,400 undrainable
 *   rows (see `generator/yearly-plan.ts`'s own history note) cannot recur — each row is
 *   consumed the first time any drain reaches it and never read again.
 *
 * RECURSION. `refreshProjection` writes only `rostering_projection`, and migration 0201
 * defines its enqueue triggers on `pattern_assignment`, `transition_day_override`,
 * `pattern_day` and `special_period_adjustment` — NOT on `rostering_projection` itself (the
 * table carries exactly one trigger, `rostering_projection_refresh_guard`, a `BEFORE INSERT
 * OR UPDATE` guard that raises when the transaction-local flag is off; it enqueues nothing).
 * A drain therefore cannot enqueue more work for itself to find — checked directly against
 * `api/db/migrations/0201_rostering_projections.sql` and confirmed there is no `CREATE
 * TRIGGER ... ON rostering_projection` anywhere in `api/db/migrations` that inserts into the
 * queue.
 */
export async function drainRefreshQueue(tx: Tx): Promise<number> {
  const rows = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection)
  if (rows.length === 0) return 0

  const scope: RefreshScope = {
    contractIds: [...new Set(rows.map((row) => row.employment_contract_id))],
    periods: [...new Set(rows.map((row) => row.period))],
  }
  const written = await refreshProjection(tx, scope)

  // Marks exactly the rows this drain just read and refreshed — not "whatever is still
  // outstanding when the mark runs" — so a row a concurrent enqueue adds between the
  // SELECT and here (there is none from `refreshProjection` itself; see RECURSION above)
  // stays outstanding for the next drain rather than being marked consumed unread. A
  // rolled-back write rolls this INSERT back too, on the same `tx`, so its rows stay
  // outstanding for the next attempt instead of being silently marked served.
  await markRefreshConsumed(tx, REFRESH_CONSUMERS.rosteringProjection, rows)

  return written
}
