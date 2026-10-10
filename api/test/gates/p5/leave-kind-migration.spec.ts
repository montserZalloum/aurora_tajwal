import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const migration1200 = new URL('../../../db/migrations/1200_leave_type_kind.sql', import.meta.url)
const migration1201 = new URL('../../../db/migrations/1201_drop_leave_type_code.sql', import.meta.url)

async function buildPreMigrationShape(client: PoolClient) {
  await client.query('SET LOCAL search_path = pg_temp, public')
  await client.query(`
    CREATE TEMP TABLE opening_balance_batch (id text PRIMARY KEY, legal_entity_id text NOT NULL);
    CREATE TEMP TABLE leave_type (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, code text NOT NULL, name_ar text NOT NULL,
      archived_at timestamptz,
      CONSTRAINT leave_type_entity_code UNIQUE (legal_entity_id, code)
    );
    CREATE TEMP TABLE migration_control_total (batch_id text NOT NULL, key text NOT NULL);
    INSERT INTO opening_balance_batch VALUES ('batch-a', 'entity-a');
    INSERT INTO leave_type (id, legal_entity_id, code, name_ar) VALUES
      ('lt-annual', 'entity-a', 'ANNUAL', 'سنوية'),
      ('lt-sick', 'entity-a', 'SICK', 'مرضية'),
      ('lt-bereavement', 'entity-a', 'BEREAVEMENT', 'وفاة'),
      ('lt-unpaid', 'entity-a', 'UNPAID', 'بدون راتب'),
      ('lt-custom', 'entity-a', 'SPORT', 'رياضية');
    INSERT INTO migration_control_total VALUES ('batch-a', 'leave_liability_days:ANNUAL');
  `)
}

describe('migration 1200–1201 · leave kind and code removal', () => {
  it('backfills legal kinds, maps other codes to other, rewrites control keys to ids, and drops code', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await buildPreMigrationShape(client)
      await client.query(await readFile(migration1200, 'utf8'))
      await client.query(await readFile(migration1201, 'utf8'))
      const { rows } = await client.query<{ id: string; kind: string }>(
        'SELECT id, kind FROM leave_type ORDER BY id',
      )
      expect(rows).toHaveLength(5)
      expect(new Map(rows.map((row) => [row.id, row.kind]))).toEqual(new Map([
        ['lt-annual', 'annual'], ['lt-sick', 'sick'], ['lt-bereavement', 'bereavement'],
        ['lt-unpaid', 'unpaid'], ['lt-custom', 'other'],
      ]))
      const control = await client.query<{ key: string }>('SELECT key FROM migration_control_total')
      expect(control.rows).toEqual([{ key: 'leave_liability_days:lt-annual' }])
      const codeColumn = await client.query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'leave_type' AND column_name = 'code'`,
      )
      expect(codeColumn.rows).toHaveLength(0)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('raises when case-folded codes would assign the same legal kind', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await buildPreMigrationShape(client)
      await client.query(`INSERT INTO leave_type (id, legal_entity_id, code, name_ar)
        VALUES ('lt-sick-case-collision', 'entity-a', 'sick', 'مرضية أخرى')`)
      await expect(client.query(await readFile(migration1200, 'utf8')))
        .rejects.toThrow(/duplicate case-folded legal kinds/i)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('raises when a stored liability key cannot resolve in its batch entity', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await buildPreMigrationShape(client)
      await client.query(`INSERT INTO migration_control_total VALUES ('batch-a', 'leave_liability_days:missing')`)
      await expect(client.query(await readFile(migration1200, 'utf8')))
        .rejects.toThrow(/does not match a leave type in its batch legal entity/i)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('raises before dropping code when live Arabic names collide after normalization', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await buildPreMigrationShape(client)
      await client.query(await readFile(migration1200, 'utf8'))
      await client.query(`INSERT INTO leave_type (id, legal_entity_id, code, name_ar)
        VALUES ('lt-name-collision', 'entity-a', 'SPORT-2', '  سنوية  ')`)
      await expect(client.query(await readFile(migration1201, 'utf8')))
        .rejects.toThrow(/duplicate normalized Arabic names/i)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })
})
