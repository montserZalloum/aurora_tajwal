import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const migrationUrl = new URL('../../../db/migrations/1240_commercial_contract_and_price_list_series.sql', import.meta.url)

function section(source: string, start: string, end: string): string {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error(`migration section not found: ${start}`)
  return source.slice(from, to)
}

async function createLegacyShape(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TEMP TABLE commercial_contract (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, client_id text NOT NULL,
      code text NOT NULL, supersedes_commercial_contract_id text, series_id text
    );
    CREATE TEMP TABLE price_list (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, commercial_contract_id text NOT NULL,
      code text NOT NULL, cloned_from_id text, series_id text
    );
  `)
}

describe('1240 explicit series backfill', () => {
  it('removes price_list.code and requires the explicit series id in the applied lane schema', async () => {
    const { rows } = await ownerPool().query<{ code_count: string; series_count: string }>(
      `SELECT
         count(*) FILTER (WHERE column_name = 'code')::text AS code_count,
         count(*) FILTER (WHERE column_name = 'series_id')::text AS series_count
       FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'price_list'`,
    )
    expect(rows).toEqual([{ code_count: '0', series_count: '1' }])
  })

  it('backfills one contract root and one grouped price-list series across a cloned chain', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await createLegacyShape(client)
      await client.query(`
        INSERT INTO commercial_contract VALUES
          ('contract-root', 'entity', 'client', 'number', NULL, NULL),
          ('contract-next', 'entity', 'client', 'number', 'contract-root', NULL);
        INSERT INTO price_list VALUES
          ('list-root', 'entity', 'contract-root', 'labor', NULL, NULL),
          ('list-next', 'entity', 'contract-root', 'labor', 'list-root', NULL);
      `)
      const migration = await readFile(migrationUrl, 'utf8')
      const preflight = migration.match(/DO \$migration\$[\s\S]*?\$migration\$;/)?.[0]
      if (!preflight) throw new Error('1240 migration has no data preflight')
      await client.query(preflight)
      await client.query(section(migration, 'WITH RECURSIVE series AS (', 'ALTER TABLE commercial_contract ALTER COLUMN series_id SET NOT NULL;'))
      await client.query(section(migration, 'WITH grouped AS (', 'ALTER TABLE price_list ALTER COLUMN series_id SET NOT NULL;'))
      const contracts = await client.query<{ id: string; series_id: string }>(
        'SELECT id, series_id FROM commercial_contract ORDER BY id',
      )
      const lists = await client.query<{ id: string; series_id: string }>(
        'SELECT id, series_id FROM price_list ORDER BY id',
      )
      expect(contracts.rows).toEqual([
        { id: 'contract-next', series_id: 'contract-root' },
        { id: 'contract-root', series_id: 'contract-root' },
      ])
      expect(lists.rows).toEqual([
        { id: 'list-next', series_id: 'list-next' },
        { id: 'list-root', series_id: 'list-next' },
      ])
      await client.query('ROLLBACK')
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
  })

  it('raises with row ids before backfill when a contract successor crosses its root code group', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await createLegacyShape(client)
      await client.query(`
        INSERT INTO commercial_contract VALUES
          ('contract-root', 'entity', 'client', 'old-number', NULL, NULL),
          ('contract-next', 'entity', 'client', 'changed-number', 'contract-root', NULL);
      `)
      const migration = await readFile(migrationUrl, 'utf8')
      const preflight = migration.match(/DO \$migration\$[\s\S]*?\$migration\$;/)?.[0]
      if (!preflight) throw new Error('1240 migration has no data preflight')
      await expect(client.query(preflight)).rejects.toThrow(/cannot map commercial_contract row\(s\) contract-next/)
      await client.query('ROLLBACK')
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
  })
  it('raises when unlinked contract roots share one client and contract number', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await createLegacyShape(client)
      await client.query(`
        INSERT INTO commercial_contract VALUES
          ('contract-root-a', 'entity', 'client', 'shared-number', NULL, NULL),
          ('contract-root-b', 'entity', 'client', 'shared-number', NULL, NULL);
      `)
      const migration = await readFile(migrationUrl, 'utf8')
      const preflight = migration.match(/DO \$migration\$[\s\S]*?\$migration\$;/)?.[0]
      if (!preflight) throw new Error('1240 migration has no data preflight')
      await expect(client.query(preflight)).rejects.toThrow(/contract-root-a, contract-root-b/)
      await client.query('ROLLBACK')
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
  })
  it('maps a changed-code price-list clone into its own unambiguous series', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await createLegacyShape(client)
      await client.query(`
        INSERT INTO commercial_contract VALUES
          ('contract-root', 'entity', 'client', 'number', NULL, NULL);
        INSERT INTO price_list VALUES
          ('list-root', 'entity', 'contract-root', 'labor', NULL, NULL),
          ('list-next', 'entity', 'contract-root', 'new-lineage', 'list-root', NULL);
      `)
      const migration = await readFile(migrationUrl, 'utf8')
      const preflight = migration.match(/DO \$migration\$[\s\S]*?\$migration\$;/)?.[0]
      if (!preflight) throw new Error('1240 migration has no data preflight')
      await client.query(preflight)
      await client.query(section(migration, 'WITH grouped AS (', 'ALTER TABLE price_list ALTER COLUMN series_id SET NOT NULL;'))
      const { rows } = await client.query<{ id: string; series_id: string }>(
        'SELECT id, series_id FROM price_list ORDER BY id',
      )
      expect(rows).toEqual([
        { id: 'list-next', series_id: 'list-next' },
        { id: 'list-root', series_id: 'list-root' },
      ])
      await client.query('ROLLBACK')
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
  })

})
