import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 gate · partitioning is schema work, not an optimisation for later.
 *
 * PRD §7.4 on a single 16 GB VPS with an HDD (DD-2): audit_event, resolution_trace
 * and phase 3's punch_event grow without bound, and converting a large table to a
 * partitioned one is a downtime event. So they are created partitioned, with twelve
 * months of runway either side and a default partition acting as a tripwire.
 *
 * The tripwire matters: a row in the default partition means the maintenance job has
 * not run for a year, AND it blocks attaching the partition that would fix it. An
 * empty default is therefore an assertion about operations, not just about DDL.
 */

const PARTITIONED = ['audit_event', 'resolution_trace']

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

describe('phase-0 gate · monthly partitions', () => {
  it.each(PARTITIONED)('%s is partitioned by range', async (table) => {
    const { rows } = await ownerPool().query<{ strategy: string; key: string }>(
      `SELECT p.partstrat AS strategy, pg_get_partkeydef(c.oid) AS key
         FROM pg_class c JOIN pg_partitioned_table p ON p.partrelid = c.oid
        WHERE c.relname = $1`,
      [table],
    )
    expect(rows, `${table} should be a partitioned table`).toHaveLength(1)
    expect(rows[0]?.strategy).toBe('r')
    expect(rows[0]?.key).toMatch(/RANGE \((at|computed_at)\)/)
  })

  it.each(PARTITIONED)('%s has the current month plus twelve either side', async (table) => {
    const names = await partitionsOf(table)
    const months: string[] = []
    for (let offset = -12; offset <= 12; offset++) {
      const base = new Date()
      const month = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + offset, 1))
      months.push(
        `${table}_${month.getUTCFullYear()}_${String(month.getUTCMonth() + 1).padStart(2, '0')}`,
      )
    }
    for (const month of months) {
      expect(names, `${month} should exist`).toContain(month)
    }
    // 25 months plus the default tripwire.
    expect(names).toHaveLength(26)
  })

  it.each(PARTITIONED)('%s has a default partition, and it is empty', async (table) => {
    const names = await partitionsOf(table)
    expect(names).toContain(`${table}_default`)
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${table}_default`,
    )
    // A row here means the maintenance job has been down for over a year — and that
    // attaching the partition which would fix it will now fail.
    expect(rows[0]?.count, `${table}_default must stay empty`).toBe('0')
  })

  it('routes a write into the partition for its month', async () => {
    await ownerPool().query(
      `INSERT INTO audit_event (id, at, entity_type, entity_id, action)
       VALUES ('01PARTITIONPROBE000000001', now(), 'legal_entity', 'probe', 'create')`,
    )
    const suffix = new Date()
    const partition = `audit_event_${suffix.getUTCFullYear()}_${String(
      suffix.getUTCMonth() + 1,
    ).padStart(2, '0')}`
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${partition} WHERE entity_id = 'probe'`,
    )
    expect(rows[0]?.count).toBe('1')

    const { rows: defaultRows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_event_default',
    )
    expect(defaultRows[0]?.count).toBe('0')
  })
})

describe('phase-0 gate · the partition-maintenance function', () => {
  it('is idempotent — creating this month again changes nothing', async () => {
    const before = await partitionsOf('audit_event')
    const { rows } = await ownerPool().query<{ created: number }>(
      "SELECT ensure_month_partitions('audit_event', 12, 12) AS created",
    )
    expect(rows[0]?.created, 'nothing new should be created').toBe(0)
    expect(await partitionsOf('audit_event')).toEqual(before)
  })

  it('creates the month ahead when asked, and only that one', async () => {
    const next = new Date()
    const month = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 13, 1))
    const name = `resolution_trace_${month.getUTCFullYear()}_${String(
      month.getUTCMonth() + 1,
    ).padStart(2, '0')}`
    // Partitions are DDL: truncateAll() does not remove them, so a test that creates
    // one drops it again or it silently changes the next run's starting state.
    await ownerPool().query(`DROP TABLE IF EXISTS ${name}`)
    try {
      const before = await partitionsOf('resolution_trace')
      const { rows } = await ownerPool().query<{ created: number }>(
        "SELECT ensure_month_partitions('resolution_trace', 12, 13) AS created",
      )
      expect(rows[0]?.created).toBe(1)
      const after = await partitionsOf('resolution_trace')
      expect(after).toHaveLength(before.length + 1)
      expect(after).toContain(name)
    } finally {
      await ownerPool().query(`DROP TABLE IF EXISTS ${name}`)
    }
  })

  it('creates a single named month idempotently', async () => {
    await ownerPool().query('DROP TABLE IF EXISTS audit_event_2031_07')
    try {
      const first = await ownerPool().query<{ name: string }>(
        "SELECT create_month_partition('audit_event', DATE '2031-07-15') AS name",
      )
      expect(first.rows[0]?.name).toBe('audit_event_2031_07')
      const second = await ownerPool().query<{ name: string }>(
        "SELECT create_month_partition('audit_event', DATE '2031-07-01') AS name",
      )
      expect(second.rows[0]?.name).toBe('audit_event_2031_07')
      expect(await partitionsOf('audit_event')).toContain('audit_event_2031_07')
    } finally {
      await ownerPool().query('DROP TABLE IF EXISTS audit_event_2031_07')
    }
  })
})
