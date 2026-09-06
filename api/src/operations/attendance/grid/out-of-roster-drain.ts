import type { Tx } from '../../../platform/db/tx.js'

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
  return notImplemented('drainAttendanceOutOfRoster', 'P3-T11c', { tx })
}

/**
 * The one place this file's own signature with no body yet says so.
 *
 * It THROWS rather than returning a plausible empty value, and it names the task that owes
 * the implementation. The alternative — a body that returns `0` — is how a control comes to
 * be present, green and dead, which is the defect phase 1 found six times and wrote its
 * whole handoff about.
 */
function notImplemented(what: string, task: string, _arguments: unknown): never {
  throw new Error(`${what} is not implemented yet — ${task} owes it (operations/attendance/grid/out-of-roster-drain.ts)`)
}
