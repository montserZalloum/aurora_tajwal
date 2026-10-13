import type { PoolClient } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pageOf, pagedList } from '../../src/platform/http/pagination.js'
import { ownerPool } from '../setup.js'

type ProbeRow = { id: string; created_at: string; value: string; bucket: string }
type ProbeTotals = { value_total: string; bucket_a_count: number }

const SELECT = 'id, created_at::text AS created_at, value, bucket'
const AGGREGATES = {
  value_total: `COALESCE(sum(value), 0)::numeric(18,4)`,
  bucket_a_count: `count(*) FILTER (WHERE bucket = 'a')::int`,
}

async function readPage(client: PoolClient, page: number, limit = 2) {
  return await pagedList<ProbeRow, ProbeTotals>(client, {
    select: SELECT,
    from: 'pagination_probe',
    orderBy: ['created_at DESC', 'id'],
    aggregates: AGGREGATES,
    page: pageOf({ page, limit }),
  })
}

describe('platform pagination', () => {
  let client!: PoolClient

  beforeEach(async () => {
    client = await ownerPool().connect()
    await client.query('DROP TABLE IF EXISTS pagination_probe')
    await client.query(`
      CREATE TEMP TABLE pagination_probe (
        id text PRIMARY KEY,
        created_at timestamptz NOT NULL,
        value numeric(18,4) NOT NULL,
        bucket text NOT NULL
      ) ON COMMIT PRESERVE ROWS`)
    await client.query(
      `INSERT INTO pagination_probe (id, created_at, value, bucket)
       VALUES
         ('A', '2026-01-03T00:00:00Z', '1.2500', 'a'),
         ('B', '2026-01-02T00:00:00Z', '2.5000', 'b'),
         ('C', '2026-01-01T00:00:00Z', '3.7500', 'a'),
         ('D', '2026-01-01T00:00:00Z', '4.0000', 'b'),
         ('E', '2025-12-31T00:00:00Z', '5.5000', 'a')`,
    )
  })

  afterEach(async () => {
    await client.query('DROP TABLE IF EXISTS pagination_probe')
    client.release()
  })

  it('isolates aggregates from same-named row columns for custom and default mappers', async () => {
    for (const custom of [false, true]) {
      const options = {
        select: SELECT,
        from: 'pagination_probe',
        orderBy: ['created_at DESC', 'id'],
        aggregates: { value: 'sum(value)::numeric(18,4)' },
        ...(custom ? {
          mapRow: (raw: Record<string, unknown>) => ({ id: raw.id, value: raw.value }),
          mapTotals: (raw: Record<string, unknown>) => ({ value: raw.value }),
        } : {}),
        page: pageOf({ page: 1, limit: 2 }),
      }
      const result = await pagedList(client, options)
      expect(result.rows).toMatchObject([{ id: 'A', value: '1.2500' }, { id: 'B', value: '2.5000' }])
      expect(result.totals).toEqual({ value: '17.0000' })
      expect(Object.keys(result.rows[0] as object).some(key => key.startsWith('__paged_list'))).toBe(false)
      const beyond = await pagedList(client, { ...options, page: pageOf({ page: 4, limit: 2 }) })
      expect(beyond.rows).toEqual([])
      expect(beyond.totals).toEqual({ value: '17.0000' })
    }
  })

  it('keeps a business total_row_count column and rejects reserved transport collisions', async () => {
    const options = {
      select: 'id, value AS total_row_count',
      from: 'pagination_probe',
      orderBy: ['id'],
      aggregates: { total_row_count: 'sum(total_row_count)::numeric(18,4)' },
      page: pageOf({ page: 1, limit: 1 }),
    }
    const result = await pagedList(client, options)
    expect(result.rows).toEqual([{ id: 'A', total_row_count: '1.2500' }])
    expect(result.total_row_count).toBe(5)
    expect(result.totals).toEqual({ total_row_count: '17.0000' })
    await expect(pagedList(client, { ...options, select: 'id, value AS total_row_count, value AS __paged_list_aggregate_0' })).rejects.toThrow('reserved transport column')
  })

  it('calculates one-based page arithmetic without clamping', () => {
    expect(pageOf({ page: 1, limit: 2 })).toEqual({ page: 1, limit: 2, offset: 0 })
    expect(pageOf({ page: 3, limit: 2 })).toEqual({ page: 3, limit: 2, offset: 4 })
  })

  it('keeps the count and aggregates stable while pages form the ordered set', async () => {
    const first = await readPage(client, 1)
    const second = await readPage(client, 2)
    const third = await readPage(client, 3)

    expect(first.rows.map((row) => row.id)).toEqual(['A', 'B'])
    expect(second.rows.map((row) => row.id)).toEqual(['C', 'D'])
    expect(third.rows.map((row) => row.id)).toEqual(['E'])
    expect([...first.rows, ...second.rows, ...third.rows].map((row) => row.id)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(first.total_row_count).toBe(5)
    expect(second.total_row_count).toBe(5)
    expect(third.total_row_count).toBe(5)
    expect(first.totals).toEqual({ value_total: '17.0000', bucket_a_count: 3 })
    expect(second.totals).toEqual(first.totals)
    expect(third.totals).toEqual(first.totals)
  })

  it('orders equal business timestamps deterministically and preserves totals past the end', async () => {
    const first = await readPage(client, 1)
    const repeated = await readPage(client, 1)
    const beyond = await readPage(client, 4)

    expect(repeated.rows.map((row) => row.id)).toEqual(first.rows.map((row) => row.id))
    expect(beyond.rows).toEqual([])
    expect(beyond.total_row_count).toBe(5)
    expect(beyond.totals).toEqual(first.totals)
  })

  it('returns full-set aggregates even when the requested filtered page is empty', async () => {
    const empty = await pagedList<ProbeRow, ProbeTotals>(client, {
      select: SELECT,
      from: 'pagination_probe',
      where: 'bucket = $1',
      values: ['missing'],
      orderBy: ['created_at DESC', 'id'],
      aggregates: AGGREGATES,
      page: pageOf({ page: 1, limit: 2 }),
    })

    expect(empty.rows).toEqual([])
    expect(empty.total_row_count).toBe(0)
    expect(empty.totals).toEqual({ value_total: '0.0000', bucket_a_count: 0 })
  })
})
