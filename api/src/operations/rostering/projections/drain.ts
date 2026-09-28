import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import type { RefreshScope } from '../index.js'
import { refreshProjection } from './refresh.js'
import { revalidateCoverageExceptions } from '../coverage-exception/revalidate.js'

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
  /**
   * Phase 4's classification (0405, P4-FIX-12c): a day_classification's roster input is the
   * same `roster_day()` walk the projection and `out_of_roster` read (spec §2.2, §2.9), so a
   * roster write stalenesses it on exactly the pairs the five enqueue triggers record.
   */
  classification: 'classification',
} as const
export type RefreshConsumer = (typeof REFRESH_CONSUMERS)[keyof typeof REFRESH_CONSUMERS]

export type RefreshPair = { employment_contract_id: string; period: string; generation: number }

/**
 * The (contract, period) pairs this consumer has not yet finished with, WITH the generation
 * each pair is currently at (PD-281, P3-FIX-09).
 *
 * A comparison against `rostering_refresh_consumption.consumed_generation`, not a plain
 * anti-join: the queue row is one fact («this pair is dirty as of generation N») and how many
 * readers have caught up to N is a different fact with a different cardinality per consumer.
 * `q.generation > COALESCE(consumed_generation, 0)` is what makes a pair outstanding again
 * after a consumer has already consumed an EARLIER generation of it — a plain `NOT EXISTS`
 * can only ever say "never consumed," which is true at most once in a pair's life. See
 * `drainRefreshQueue`'s header below for why that was the defect. `rostering_refresh_consumer`
 * is a registry with a foreign key, so a typo in a consumer name is an error at the first
 * drain rather than a consumer that appears to have nothing outstanding forever.
 */
export async function outstandingRefreshPairs(
  tx: Tx,
  consumer: RefreshConsumer,
): Promise<RefreshPair[]> {
  const { rows } = await tx.query<RefreshPair>(
    `SELECT q.employment_contract_id, q.period, q.generation
       FROM rostering_projection_refresh_queue q
      WHERE q.generation > COALESCE(
              (SELECT c.consumed_generation
                 FROM rostering_refresh_consumption c
                WHERE c.employment_contract_id = q.employment_contract_id
                  AND c.period = q.period
                  AND c.consumer = $1),
              0
            )`,
    [consumer],
  )
  return rows
}

/**
 * Records that this consumer is finished with exactly these pairs, AT the generation each was
 * read at.
 *
 * `ON CONFLICT … DO UPDATE SET consumed_generation = GREATEST(existing, EXCLUDED.…)` rather
 * than `DO NOTHING` (PD-281): a second drain that only ever re-marks the SAME generation must
 * be a no-op — the `GREATEST` makes that true without a round trip to check first — but a
 * pair the caller read at a NEWER generation than this consumer had previously consumed must
 * advance, or the pair would look outstanding forever despite having just been served.
 * `consumed_at` only moves when the generation actually advances, for the same reason 0205
 * gave it a marker in the first place: it is the timestamp somebody debugging a stale number
 * reads, and a no-op re-mark of an unchanged generation is not new information for them
 * either. `generation` is REQUIRED on `RefreshPair`, deliberately: a caller may never mark a
 * pair consumed without the generation it actually read it at — a default would let a
 * hand-built pair silently under-claim (and reopen a served pair) or over-claim (and hide a
 * write it never saw). Still a status row and never a DELETE — the app role has no DELETE
 * grant anywhere (INV-10).
 */
export async function markRefreshConsumed(
  tx: Tx,
  consumer: RefreshConsumer,
  pairs: readonly RefreshPair[],
): Promise<void> {
  if (pairs.length === 0) return
  await tx.query(
    `INSERT INTO rostering_refresh_consumption
       (employment_contract_id, period, consumer, consumed_generation)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::int[])
     ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
       SET consumed_generation = GREATEST(
             rostering_refresh_consumption.consumed_generation,
             EXCLUDED.consumed_generation
           ),
           consumed_at = CASE
             WHEN EXCLUDED.consumed_generation > rostering_refresh_consumption.consumed_generation
               THEN now()
             ELSE rostering_refresh_consumption.consumed_at
           END`,
    [
      pairs.map((pair) => pair.employment_contract_id),
      pairs.map((pair) => pair.period),
      pairs.map(() => consumer),
      pairs.map((pair) => pair.generation),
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
 *   UPDATE SET generation = generation + 1, enqueued_at = now(), reason = EXCLUDED.reason`
 *   (0201, re-created by `0309_refresh_queue_generation.sql` per PD-281). A SECOND write to
 *   the same pair therefore DOES leave a trace now — a bumped `generation` — and a filter
 *   COULD be built on it ("only pairs whose generation moved since my transaction's own
 *   read"). That would in fact catch `test/gates/p2/holiday-change-…`'s case: its
 *   `beforeEach` seeds a `pattern_assignment` for `world.contractId` covering July BEFORE the
 *   test's `POST /api/holidays` runs, and the assignment's own enqueue trigger's generation
 *   bump on that pair predates the holiday transaction's own start. The reason this file
 *   still does not scope to "mine" is a different one: the pair another, CONCURRENT
 *   transaction dirtied must be caught too, and no filter framed in terms of "since my
 *   transaction started" can distinguish "dirtied by someone else, before me" (must refresh)
 *   from "dirtied by someone else, and already refreshed by them" (must not re-do the work,
 *   merely uneconomical) without itself becoming the anti-join this file already runs. A
 *   generation delta is also not a count of writes to weight that decision by: one
 *   `UPDATE pattern_assignment` fires BOTH `pattern_assignment_enqueue_update` (NEW table)
 *   and `pattern_assignment_enqueue_update_old` (OLD table, 0201:237-240) as two separate
 *   statement triggers, so a single UPDATE can advance one pair's `generation` by 2 — "the
 *   generation moved" answers "was this pair dirtied," never "by how many logical writes."
 *
 *   So this reads and refreshes EVERY outstanding pair, unconditionally — never scoped to
 *   "mine." `refreshProjection` is a pure recompute, never incremental, so re-refreshing a
 *   pair someone else already enqueued is wasteful, never wrong, and comparing generations
 *   (`outstandingRefreshPairs`, `markRefreshConsumed`, both above) is what keeps that waste
 *   bounded: a row is read and marked consumed AT MOST ONCE PER GENERATION, not — as this
 *   comment used to claim — "at most once across its whole life." That claim was PD-281's
 *   defect: 0205's `consumed_at` and 0298's per-consumer consumption row could each only ever
 *   record ONE service of a pair, so a later write that re-dirtied an already-consumed pair
 *   left every consumer believing it was still served. `generation`/`consumed_generation`
 *   fix that by making "served" a claim about a SPECIFIC version of the pair rather than
 *   about the pair's identity — a row is still consumed at most once per generation it is
 *   ever enqueued at, so the backlog this file's first version measured at ~11,400
 *   undrainable rows (see `generator/yearly-plan.ts`'s own history note) still cannot recur.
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
/**
 * THE OTHER CONSUMERS' DRAINS (P3-T24d, PD-335). PD-150's boundary is that nothing under
 * `operations/rostering` imports `operations/attendance`, yet every one of this file's seven
 * production call sites dirties `attendance_record.out_of_roster` exactly as it dirties the
 * projection (0298's own header). So the attendance module — which already imports THIS
 * module's barrel, the allowed direction — REGISTERS its drain here at boot, and
 * `drainRefreshQueue` runs every registered hook on the SAME `tx` after its own work: a
 * hook failure rolls the dirtying write back exactly as a projection failure does, and the
 * call sites never learn a second reader exists. Keyed by consumer name, so registering
 * twice (`createTestApp()` compiles `AppModule` once per spec file) replaces rather than
 * duplicates. The projection consumer never registers here — it IS this function.
 */
/**
 * A registered consumer's drain. `ctx` is the WRITING request's context when the caller has
 * one (`drainRefreshQueue`'s own parameter), so a consumer that opens a `classification_run`
 * can record who clicked — the writer's actor, never a synthetic one. It is optional because
 * every caller has a `Tx` and most do not have a session: a generator's own drain and a
 * spec's direct `withTransaction((tx) => drainRefreshQueue(tx))` pass nothing, and a
 * consumer must treat that as «no accountable actor» rather than inventing one.
 */
type RefreshDrainHook = (tx: Tx, ctx?: WriteContext) => Promise<unknown>
const refreshDrainHooks = new Map<RefreshConsumer, RefreshDrainHook>()

export function registerRefreshDrainHook(
  consumer: RefreshConsumer,
  hook: RefreshDrainHook,
): RefreshDrainHook | undefined {
  if (consumer === REFRESH_CONSUMERS.rosteringProjection) {
    throw new Error('registerRefreshDrainHook: the projection consumer is drainRefreshQueue itself')
  }
  const previous = refreshDrainHooks.get(consumer)
  refreshDrainHooks.set(consumer, hook)
  // The hook this one REPLACED, so a caller that registered a temporary one (a spy in a
  // spec) can put back exactly what was there — the registry has no other memory.
  return previous
}

/** Removes a consumer's hook. A spec that registered a spy over NOTHING restores the
 *  registry with this; production never calls it. */
export function unregisterRefreshDrainHook(consumer: RefreshConsumer): void {
  refreshDrainHooks.delete(consumer)
}

export async function drainRefreshQueue(tx: Tx, ctx?: WriteContext): Promise<number> {
  // 0745: before anything reads the roster, a coverage exception whose underlying roster
  // just moved (a holiday, a special period, a pattern-day edit) leaves it — its status change
  // re-dirties its months, so the pairs are re-read below and every consumer sees the roster
  // without it. See `coverage-exception/revalidate.ts`.
  await revalidateCoverageExceptions(tx, await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection), ctx)
  const rows = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection)

  let written = 0
  if (rows.length > 0) {
    const scope: RefreshScope = {
      contractIds: [...new Set(rows.map((row) => row.employment_contract_id))],
      periods: [...new Set(rows.map((row) => row.period))],
    }
    written = await refreshProjection(tx, scope)

    // Marks exactly the rows this drain just read and refreshed — not "whatever is still
    // outstanding when the mark runs" — so a row a concurrent enqueue adds between the
    // SELECT and here (there is none from `refreshProjection` itself; see RECURSION above)
    // stays outstanding for the next drain rather than being marked consumed unread. A
    // rolled-back write rolls this INSERT back too, on the same `tx`, so its rows stay
    // outstanding for the next attempt instead of being silently marked served.
    await markRefreshConsumed(tx, REFRESH_CONSUMERS.rosteringProjection, rows)
  }

  // The registered consumers drain on the same `tx`, UNCONDITIONALLY — their outstanding
  // sets are their own (a pair the projection has already consumed may still be outstanding
  // for a consumer that was not registered when the projection read it), so the early
  // return above must not skip them.
  for (const [consumer, hook] of refreshDrainHooks.entries()) {
    try {
      await hook(tx, ctx)
    } catch (error) {
      // The failing CONSUMER is named — a `POST /holidays` that 500s because the attendance
      // drain threw must not read like a projection failure (review B); the cause travels
      // with it, and the throw still rolls the whole `tx` back.
      throw new Error(`drainRefreshQueue: consumer ${consumer}'s drain hook failed`, { cause: error })
    }
  }

  return written
}
