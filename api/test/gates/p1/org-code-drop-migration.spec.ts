import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const MIGRATION = new URL('../../../db/migrations/1279_drop_client_site_profile_codes.sql', import.meta.url)

async function buildPreMigrationShape(client: PoolClient) {
  await client.query(`
    CREATE TEMP TABLE client (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, code text NOT NULL UNIQUE,
      name_ar text NOT NULL, archived_at timestamptz
    );
    CREATE TEMP TABLE site (
      id text PRIMARY KEY, client_id text NOT NULL, code text NOT NULL UNIQUE,
      name_ar text NOT NULL, archived_at timestamptz
    );
    CREATE TEMP TABLE site_profile (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, code text NOT NULL UNIQUE,
      name_ar text NOT NULL
    );
  `)
}

it('runs migration 1279 on legacy tables and refuses each ambiguous name scope', async () => {
  const migration = await readFile(MIGRATION, 'utf8')
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query('SET LOCAL search_path = pg_temp, public')
    await client.query('SAVEPOINT successful_drop')
    await buildPreMigrationShape(client)
    await client.query(`
      INSERT INTO client VALUES ('c1','le1','C-1',' عميل ',NULL), ('c2','le1','C-2','عميل مؤرشف',now());
      INSERT INTO site VALUES ('s1','c1','S-1','موقع',NULL), ('s2','c1','S-2','موقع مؤرشف',now());
      INSERT INTO site_profile VALUES ('p1','le1','P-1','ملف');
    `)
    await client.query(migration)
    const columns = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema LIKE 'pg_temp_%' AND table_name IN ('client','site','site_profile')`,
    )
    expect(columns.rows.filter((row) => row.column_name === 'code')).toHaveLength(0)
    expect(columns.rows.some((row) => row.table_name === 'client' && row.column_name === 'name_ar')).toBe(true)
    await client.query('ROLLBACK TO SAVEPOINT successful_drop')

    const cases = [
      {
        name: 'duplicate live client names in one entity',
        setup: `INSERT INTO client VALUES ('a','le1','A','اسم',NULL), ('b','le1','B',' اسم ',NULL)`,
        expected: /duplicate live Arabic client names/,
      },
      {
        name: 'duplicate live site names for one client',
        setup: `INSERT INTO site VALUES ('a','c1','A','اسم',NULL), ('b','c1','B',' اسم ',NULL)`,
        expected: /duplicate live Arabic site names/,
      },
      {
        name: 'duplicate profile names in one entity',
        setup: `INSERT INTO site_profile VALUES ('a','le1','A','اسم'), ('b','le1','B',' اسم ')`,
        expected: /duplicate Arabic profile names/,
      },
    ]
    for (const [index, scenario] of cases.entries()) {
      const savepoint = `duplicate_case_${index}`
      await client.query(`SAVEPOINT ${savepoint}`)
      await buildPreMigrationShape(client)
      await client.query(scenario.setup)
      await expect(client.query(migration), scenario.name).rejects.toThrow(scenario.expected)
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`)
    }
    await client.query('ROLLBACK')
  } finally {
    client.release()
  }
})
