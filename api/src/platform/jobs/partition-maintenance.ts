/**
 * Partition maintenance — the job that keeps the runway ahead of the writes.
 *
 * Migration 0007 creates monthly partitions for `audit_event` and `resolution_trace`
 * covering the current month ± 12, plus a default partition on each as a tripwire.
 * The window it creates is fixed at migration time; the calendar is not. Every month
 * that rolls over spends one month of that runway, so something has to keep extending
 * it. That something is this job: spec §7 schedules it on the 20th of each month
 * (pg-boss, PRD §2.4), far enough before the month turns to leave time to notice it
 * did not run.
 *
 * What it must do — and what `api/test/gates/p0/partition-job-idempotent.spec.ts`
 * holds it to:
 *
 *   - For BOTH partitioned tables, ensure every month from the current one through
 *     twelve months ahead has a partition. Twelve ahead, not one: a job that only
 *     ever creates next month erodes the runway from twelve months to one, and then
 *     the first missed run is a refused write rather than a warning.
 *   - Return the names of the partitions it actually created (`audit_event_2027_09`
 *     and so on) — newly created ones only. Operations reads this list: empty on the
 *     20th is the healthy answer, and a non-empty one names the month that was late.
 *   - Be idempotent. pg-boss retries a failed job, and an operator who is not sure
 *     the schedule fired will run it by hand; a second run on the same day must
 *     create nothing and report an empty list. `create_month_partition` and
 *     `ensure_month_partitions` (migration 0007) are already idempotent, so the job
 *     composes them rather than issuing its own `CREATE TABLE`.
 *   - Connect as the database owner. Creating a partition is DDL and the application
 *     role has no such grant (migration 0002, INV-10), so this takes the owner
 *     connection migrations use — not `appPool()`.
 *
 * Whether it also backfills months behind the current one is left open: the migration
 * has already created those and nothing writes into the past, so the gate asserts
 * only the runway ahead.
 *
 * The default partitions are the alarm this job exists to keep silent. A row in
 * `audit_event_default` means maintenance has been down for over a year, and it also
 * means the partition that would fix it can no longer be attached — its range
 * overlaps rows already sitting in the default. Recovery then stops being "start the
 * job" and becomes "move rows out of a table nobody has ever moved rows out of",
 * discovered at whatever hour a write first fails.
 */
export async function runPartitionMaintenance(): Promise<{ created: string[] }> {
  throw new Error('runPartitionMaintenance() is implemented by P0-T18')
}
