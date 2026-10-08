import { REFRESH_CONSUMERS, markRefreshConsumed, outstandingRefreshPairs } from '../../rostering/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import { publishAttendanceSheetChange } from '../records/sheet-change-hooks.js'
import { createPayableService } from '../records.factories.js'

/**
 * P3-T11c owns this file. See `queues/escalation.job.ts`'s header for why a throwing
 * free-function body moves out of the barrel before the wave, into a file its own lane
 * already owns by `tasks.md` (PD-150, PD-180): `index.ts` says of itself that «nothing in
 * a wave has a reason to edit this barrel», and a lane's own throwing seam belongs beside
 * the lane that owes it.
 *
 * Recomputes `attendance_record.out_of_roster` for every (contract, period) pair this
 * consumer has not yet finished with, INSIDE the caller's transaction. Returns the number
 * of records it moved.
 *
 * WHY IT EXISTS AT ALL (PD-150). 0301's triggers fire on writes to `attendance_record`, and
 * a roster change writes `pattern_assignment` — so the flag goes stale with nothing to
 * unstale it. `drainRefreshQueue` refreshes only the projection. The queue itself is
 * rostering's, and this drain reads it through rostering's own surface —
 * `outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster)` then
 * `markRefreshConsumed` — rather than reimplementing the anti-join, which is exactly what
 * 0298 and `projections/drain.ts` were split per-consumer to allow
 * (`gates/p3/refresh-queue-consumers.spec.ts` already drains this consumer today).
 *
 * The transaction is a parameter for the reason `refreshRosteringProjection`'s is: a
 * rollback of the write that dirtied the queue must roll back this recompute AND leave the
 * pairs outstanding for the next attempt.
 */
export async function drainAttendanceOutOfRoster(tx: Tx): Promise<number> {
  const pairs = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster)
  if (pairs.length === 0) return 0

  // The rows this batch of pairs covers, and their flag BEFORE the refresh — read first, in
  // its own round trip, because the trigger below fires as an AFTER STATEMENT trigger and its
  // write is not reliably visible to a later part of the SAME statement (a data-modifying CTE
  // gives no such guarantee; two statements do). `ORDER BY ar.id` so the UPDATE below always
  // locks an overlapping row set in the SAME order across two concurrent drains — 0309's own
  // rationale for its triggers' `ORDER BY 1, 2` (`0309:36-42`), one table over: without a
  // deterministic order, two sessions' UPDATEs can lock the same rows in different sequence
  // and deadlock (`40P01`) with nothing on this path to retry it.
  const { rows: targets } = await tx.query<{
    id: string
    out_of_roster: boolean
    legal_entity_id: string
  }>(
    `SELECT ar.id, ar.out_of_roster, ar.legal_entity_id
       FROM attendance_record ar
       JOIN unnest($1::text[], $2::text[]) AS pair(employment_contract_id, period)
         ON pair.employment_contract_id = ar.employment_contract_id
        AND ar.entry_date >= to_date(pair.period || '-01', 'YYYY-MM-DD')
        AND ar.entry_date <  to_date(pair.period || '-01', 'YYYY-MM-DD') + interval '1 month'
      ORDER BY ar.id`,
    [pairs.map((pair) => pair.employment_contract_id), pairs.map((pair) => pair.period)],
  )

  if (targets.length > 0) {
    // A benign UPDATE — it changes nothing itself — fired purely to re-enter 0301's
    // `attendance_record_out_of_roster_update` AFTER STATEMENT trigger
    // (`attendance_set_out_of_roster()`), which recomputes `out_of_roster` from
    // `rostering_day()` for exactly the rows this statement touches. That trigger is the
    // ONLY thing that may write this column (PD-109); this drain never computes the flag
    // itself, or it would be a second implementation of the override-first precedence PD-118
    // exists to prevent.
    await tx.query(`UPDATE attendance_record SET updated_at = now() WHERE id = ANY($1::text[])`, [
      targets.map((row) => row.id),
    ])
  }

  await markRefreshConsumed(tx, REFRESH_CONSUMERS.attendanceOutOfRoster, pairs)

  if (targets.length === 0) return 0

  const { rows: after } = await tx.query<{ id: string; out_of_roster: boolean }>(
    `SELECT id, out_of_roster FROM attendance_record WHERE id = ANY($1::text[])`,
    [targets.map((row) => row.id)],
  )
  const afterById = new Map(after.map((row) => [row.id, row.out_of_roster]))
  const changed = targets.filter((row) => afterById.get(row.id) !== row.out_of_roster)
  // The flag is an INPUT to `payable_seconds` (the §2.8 gate withholds an unaccepted
  // out-of-roster day whole), so a moved flag leaves the stored payable stale until something
  // recomputes it — and nothing else on a roster write does. Without this, a day imported
  // before its roster existed kept `payable_seconds = 0` after the roster arrived, and every
  // reader downstream (classification's `actual_seconds`, T-16's hours, the payslip) saw 0.
  // Recomputed here, on the drain's own transaction (payable joins it), and before the
  // classification consumer drains: hooks run in registration order and this module
  // registers first.
  const payable = createPayableService()
  for (const row of changed) await payable.payable(row.id)
  for (const legalEntityId of [...new Set(changed.map((row) => row.legal_entity_id))]) {
    await publishAttendanceSheetChange({
      tx,
      legalEntityId,
      attendanceRecordIds: changed
        .filter((row) => row.legal_entity_id === legalEntityId)
        .map((row) => row.id),
      actorId: null,
      source: 'job',
    })
  }
  return changed.length
}
