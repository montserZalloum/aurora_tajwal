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
 *   - For every listed partitioned table, ensure every month from the current one through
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
import pg from 'pg'
import { dbConfig } from '../db/config.js'

/**
 * The two tables migration 0007 partitions monthly (this list never gained the
 * `punch_event` the header comment used to promise — pre-existing, out of scope here),
 * plus 0606's `notification` (spec §1.4, PD-456 — P6-T01a) and reporting's
 * `report_run_row` (R-19). Both later tables are maintained on the same owner connection.
 */
const PARTITIONED_TABLES = ['audit_event', 'resolution_trace', 'notification', 'report_run_row'] as const
type PartitionedTable = (typeof PARTITIONED_TABLES)[number]
const REPORT_RUN_PARTITIONED_TABLES = ['report_run_row'] as const satisfies readonly PartitionedTable[]

/** How far ahead of the current month the job keeps the runway (spec §7, migration 0007). */
const RUNWAY_MONTHS_AHEAD = 12

/** The `YYYY_MM` suffix migration 0007's `format('%s_%s', …)` produces, in UTC. */
function monthSuffix(offset: number, now: Date = new Date()): string {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
  return `${month.getUTCFullYear()}_${String(month.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The partitions currently attached to `table`, as their catalog names. */
async function partitionsOf(client: pg.Client, table: string): Promise<Set<string>> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT c.relname AS name
       FROM pg_inherits i
       JOIN pg_class c ON c.oid = i.inhrelid
       JOIN pg_class p ON p.oid = i.inhparent
      WHERE p.relname = $1`,
    [table],
  )
  return new Set(rows.map((r) => r.name))
}

/**
 * For every listed partitioned table, ensures every month from the current one through
 * `RUNWAY_MONTHS_AHEAD` months ahead has a partition, and reports which ones it had
 * to create. All DDL runs through migration 0007's `ensure_month_partitions` /
 * `create_month_partition` — already idempotent — so this function only adds the
 * before/after introspection an operator's report needs; it issues no `CREATE TABLE`
 * of its own.
 *
 * Connects as the database owner (`dbConfig().ownerUrl`), the same connection
 * migrations use: creating a partition is DDL, and the application role has no such
 * grant (migration 0002, INV-10).
 */
async function maintainPartitions(
  tables: readonly PartitionedTable[],
): Promise<{ created: string[] }> {
  const client = new pg.Client({ connectionString: dbConfig().ownerUrl })
  await client.connect()
  try {
    const created: string[] = []
    for (const table of tables) {
      const expected: string[] = []
      for (let offset = 0; offset <= RUNWAY_MONTHS_AHEAD; offset++) {
        expected.push(`${table}_${monthSuffix(offset)}`)
      }

      const before = await partitionsOf(client, table)
      await client.query('SELECT ensure_month_partitions($1, 0, $2)', [
        table,
        RUNWAY_MONTHS_AHEAD,
      ])

      for (const name of expected) {
        if (!before.has(name)) created.push(name)
      }
    }
    return { created }
  } finally {
    await client.end()
  }
}

/**
 * The scheduled maintenance job keeps the runway for every partitioned table. A report
 * drain only needs its own result table, so it uses this narrower owner-connection path
 * instead of running unrelated DDL on its first request (R-19).
 */
export async function runReportRunRowPartitionMaintenance(): Promise<{ created: string[] }> {
  return maintainPartitions(REPORT_RUN_PARTITIONED_TABLES)
}

/** The scheduled job maintains every table's runway (spec §7, migration 0007). */
export async function runPartitionMaintenance(): Promise<{ created: string[] }> {
  return maintainPartitions(PARTITIONED_TABLES)
}
