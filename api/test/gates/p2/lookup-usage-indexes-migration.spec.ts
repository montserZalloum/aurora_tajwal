import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { afterEach, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const migration = await readFile(new URL('../../../db/migrations/1231_lookup_usage_indexes.sql', import.meta.url), 'utf8')
let client: PoolClient | undefined

afterEach(async () => {
  if (client) {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
    client = undefined
  }
})

describe('migration 1231 · lookup usage indexes', () => {
  it('executes the real migration against temporary pre-index tables', async () => {
    client = await ownerPool().connect()
    await client.query('BEGIN')
    await client.query(`
      CREATE TEMP TABLE payslip_line (id text PRIMARY KEY, settlement_category_id text);
      CREATE TEMP TABLE non_labor_item (id text PRIMARY KEY, kind_id text);
    `)
    await client.query(migration)

    const { rows } = await client.query<{ indexname: string }>(`
      SELECT indexname FROM pg_indexes
       WHERE schemaname LIKE 'pg_temp_%'
         AND indexname = ANY($1::text[])
       ORDER BY indexname
    `, [[
      'payslip_line_settlement_category_id_idx',
      'non_labor_item_kind_id_idx',
    ]])
    expect(rows.map((row) => row.indexname)).toEqual([
      'non_labor_item_kind_id_idx',
      'payslip_line_settlement_category_id_idx',
    ])
  })
})
