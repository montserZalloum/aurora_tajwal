import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { runPartitionMaintenance } from '../../../src/platform/jobs/partition-maintenance.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, gate.md §2 — `api/test/gates/p0/partition-job-idempotent.spec.ts`,
 * the job half of "`audit_event` and `resolution_trace` are partitioned monthly,
 * current ± 12 exist; the maintenance job creates the next month and is idempotent".
 *
 * Green when P0-T18 lands (`api/src/platform/jobs/partition-maintenance.ts` plus its
 * pg-boss schedule on the 20th, spec §7).
 *
 * The schema half — the tables are partitioned by range, the ± 12 window exists, each
 * has an empty default — is `partitions.spec.ts` and is already green. This file does
 * not repeat it. It also does not repeat that file's tests of the SQL functions
 * themselves; those prove `ensure_month_partitions` is idempotent, which is a
 * different claim from "the job is idempotent". A job can call an idempotent function
 * and still report six months created every single run, and an operations list that
 * cries wolf every month is one nobody reads on the month it is telling the truth.
 *
 * There is no gate.md §3 manual step to automate here. §3.9 is the other half of
 * P0-T18 (backup and restore) and stays a manual walk-through; a task that fires on
 * the 20th cannot be checked by hand at gate time at all, which is precisely why it
 * needs a test.
 *
 * Why it matters, in the order the damage arrives. Migration 0007 built twelve months
 * of runway and the calendar spends it, one month at a time, whether or not anyone is
 * watching. Nothing breaks for a year — and a failure that stays invisible for a year
 * is a failure nobody is on the lookout for. Then writes start landing in the default
 * partition: every audited read of person data, every resolved number. The default
 * fills, and now the partition that would fix it cannot be attached, because its
 * range overlaps rows already sitting there. The fix stops being "restart the job"
 * and becomes "move rows out of a table nobody has ever had to move rows out of",
 * found out at whatever hour a payroll accountant's save first fails.
 *
 * So the scenarios below are operational, not decorative: the job fills the holes, it
 * names what it filled, it is safe to run twice on the same day (pg-boss retries, and
 * an operator unsure whether the schedule fired will run it by hand), it covers both
 * tables rather than the one someone remembered, and — the assertion that ties it all
 * together — a write dated in a month the job has just created lands in that month's
 * partition rather than in the tripwire.
 */

/** The two tables migration 0007 partitions monthly. Phase 3 adds `punch_event`. */
const PARTITIONED = ['audit_event', 'resolution_trace']

/** How far ahead of the current month the job keeps the runway (spec §7, migration 0007). */
const RUNWAY_MONTHS = 12

/** The `YYYY_MM` suffix of the month `offset` months from now, in UTC. */
function monthSuffix(offset: number, now: Date = new Date()): string {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
  return `${month.getUTCFullYear()}_${String(month.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The partition name migration 0007's `format('%s_%s', …)` produces for that month. */
function partitionName(table: string, offset: number): string {
  return `${table}_${monthSuffix(offset)}`
}

/** An instant comfortably inside the month `offset` months from now, as ISO-8601. */
function midMonth(offset: number, now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 15, 9)).toISOString()
}

/**
 * The partitions currently attached to `table`. Deliberately a local copy of the same
 * query in `partitions.spec.ts`: the two files assert different things and should not
 * be able to break each other.
 */
async function partitionsOf(table: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ name: string }>(
    `SELECT c.relname AS name
       FROM pg_inherits i
       JOIN pg_class c ON c.oid = i.inhrelid
       JOIN pg_class p ON p.oid = i.inhparent
      WHERE p.relname = $1
      ORDER BY 1`,
    [table],
  )
  return rows.map((r) => r.name)
}

/** Punches holes in the runway on both tables, the way a stalled job would. */
async function dropMonths(offsets: number[]): Promise<void> {
  for (const table of PARTITIONED) {
    for (const offset of offsets) {
      await ownerPool().query(`DROP TABLE IF EXISTS ${partitionName(table, offset)}`)
    }
  }
}

const MONTH_PARTITION = /^(audit_event|resolution_trace)_\d{4}_\d{2}$/

/**
 * Puts the partition layout back exactly as migration 0007 left it: current ± 12 and
 * the default, nothing else. Partitions are DDL — `truncateAll()` removes rows, not
 * tables — so a test that drops one, or a job that creates a month further out than
 * the declared runway, would silently change the starting state for every file after
 * it. `partitions.spec.ts` counts partitions and would be the one to fail, pointing
 * at the wrong file.
 */
async function restoreMigrationWindow(): Promise<void> {
  const window = new Set<string>()
  for (const table of PARTITIONED) {
    for (let offset = -12; offset <= 12; offset++) window.add(partitionName(table, offset))
  }
  for (const table of PARTITIONED) {
    for (const name of await partitionsOf(table)) {
      if (!MONTH_PARTITION.test(name) || window.has(name)) continue
      await ownerPool().query(`DROP TABLE IF EXISTS ${name}`)
    }
    await ownerPool().query('SELECT ensure_month_partitions($1, 12, 12)', [table])
  }
}

beforeAll(async () => {
  // Every expectation below names a month computed in UTC, while the job's SQL names
  // it with `date_trunc('month', now())` in the session's timezone. They agree today
  // because the test database runs on UTC. If that ever changes, the divergence shows
  // up here with its cause attached rather than as a partition that "should exist".
  const { rows } = await ownerPool().query<{ month: string }>(
    "SELECT to_char(date_trunc('month', now()), 'YYYY_MM') AS month",
  )
  expect(rows[0]?.month, 'the test database session must agree with UTC on the month').toBe(
    monthSuffix(0),
  )
})

afterEach(restoreMigrationWindow)

describe('phase-0 gate · the partition-maintenance job', () => {
  it('creates the month that is missing, and names it, on both tables', async () => {
    // The hole a month roll-over leaves: yesterday's furthest partition is today's
    // twelfth month ahead, and it does not exist yet. This is the job's whole purpose,
    // once a month, for the life of the system.
    await dropMonths([RUNWAY_MONTHS])

    const { created } = await runPartitionMaintenance()

    // Named, not counted. The list is what an operator reads on the morning of the
    // 21st, and "2" tells them nothing about which table was short.
    expect(created.toSorted()).toEqual(
      [
        partitionName('audit_event', RUNWAY_MONTHS),
        partitionName('resolution_trace', RUNWAY_MONTHS),
      ].toSorted(),
    )
    for (const table of PARTITIONED) {
      expect(await partitionsOf(table)).toContain(partitionName(table, RUNWAY_MONTHS))
    }
  })

  it('creates nothing on a second run in the same state', async () => {
    // The first call leaves the database in the state the schedule leaves it in.
    await runPartitionMaintenance()
    const before = new Map<string, string[]>()
    for (const table of PARTITIONED) before.set(table, await partitionsOf(table))

    const { created } = await runPartitionMaintenance()

    // Not "created nothing new" — created nothing, and said so. pg-boss retries, and
    // an operator who cannot tell whether the 20th's run fired will run it again; a
    // job that reports work it did not do trains everyone to ignore the report.
    expect(created).toEqual([])
    for (const table of PARTITIONED) {
      expect(await partitionsOf(table), `${table} partitions must be untouched`).toEqual(
        before.get(table),
      )
    }
  })

  it('fills every hole in the runway, not only the newest month', async () => {
    // A job that has been failing quietly for a few months leaves a gap in the middle,
    // not a neat edge. Catching up must mean catching up on all of it: one un-created
    // month in the middle of the window is one month of writes into the default.
    const holes = [4, 8, RUNWAY_MONTHS]
    await dropMonths(holes)

    const { created } = await runPartitionMaintenance()

    const expected = PARTITIONED.flatMap((table) =>
      holes.map((offset) => partitionName(table, offset)),
    )
    expect(created.toSorted()).toEqual(expected.toSorted())

    for (const table of PARTITIONED) {
      const names = await partitionsOf(table)
      for (let offset = 0; offset <= RUNWAY_MONTHS; offset++) {
        const month = partitionName(table, offset)
        expect(names, `${month} should exist once maintenance has run`).toContain(month)
      }
    }
  })

  it.each(PARTITIONED)('leaves %s_default empty', async (table) => {
    await dropMonths([RUNWAY_MONTHS])
    await runPartitionMaintenance()

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${table}_default`,
    )
    // The tripwire, re-armed. A row here means the job has been down for over a year
    // AND that attaching the partition which would fix it will now fail, so the
    // cheapest possible assertion buys the loudest possible warning.
    expect(rows[0]?.count, `${table}_default must stay empty`).toBe('0')
  })

  it('routes a write dated in the newly created month into that month, not the default', async () => {
    // The one that matters operationally. Everything above is about table names; this
    // is about whether an audited read in September 2027 is still findable in 2028.
    // Creating a partition whose bounds are wrong — off by a month, or created for the
    // wrong table — passes every name check above and still sends the write to the
    // tripwire, which is the failure the job exists to prevent.
    await dropMonths([RUNWAY_MONTHS])
    await runPartitionMaintenance()

    const at = midMonth(RUNWAY_MONTHS)
    await ownerPool().query(
      `INSERT INTO audit_event (id, at, entity_type, entity_id, action)
       VALUES ('01PARTITIONJOBPROBE0000001', $1, 'legal_entity', 'partition-job-probe', 'create')`,
      [at],
    )
    await ownerPool().query(
      `INSERT INTO resolution_trace
         (id, computed_at, subject_ref, produced_value, steps, rule_set_id, rule_set_version)
       VALUES ('01PARTITIONJOBPROBE0000002', $1,
               '{"person_id": "partition-job-probe"}'::jsonb,
               '{"value": "1.0000"}'::jsonb, '[]'::jsonb, 'partition-job-probe', 1)`,
      [at],
    )

    for (const table of PARTITIONED) {
      const partition = partitionName(table, RUNWAY_MONTHS)
      // `truncateAll()` ran before this test, so the probe row is the only row there.
      const { rows } = await ownerPool().query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${partition}`,
      )
      expect(rows[0]?.count, `the write should have landed in ${partition}`).toBe('1')

      const { rows: tripwire } = await ownerPool().query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${table}_default`,
      )
      expect(tripwire[0]?.count, `${table}_default must stay empty`).toBe('0')
    }
  })
})
