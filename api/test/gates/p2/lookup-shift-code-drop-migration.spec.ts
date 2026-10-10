import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { ownerPool } from '../../setup.js'

const migration = await readFile(new URL('../../../db/migrations/1230_drop_lookup_shift_codes.sql', import.meta.url), 'utf8')
let client: PoolClient | undefined

async function beginPreMigrationShape(withDuplicate = false): Promise<PoolClient> {
  client = await ownerPool().connect()
  await client.query('BEGIN')
  await client.query(`
    CREATE TEMP TABLE job_title (id text PRIMARY KEY, legal_entity_id text NOT NULL, code text NOT NULL CONSTRAINT job_title_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE contract_type (id text PRIMARY KEY, code text NOT NULL CONSTRAINT contract_type_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE bank (id text PRIMARY KEY, code text NOT NULL CONSTRAINT bank_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE allowance_type (id text PRIMARY KEY, code text NOT NULL CONSTRAINT allowance_type_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE settlement_category (id text PRIMARY KEY, code text NOT NULL CONSTRAINT settlement_category_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE non_labor_kind (id text PRIMARY KEY, code text NOT NULL CONSTRAINT non_labor_kind_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE exchange_house (id text PRIMARY KEY, code text NOT NULL CONSTRAINT exchange_house_code_key UNIQUE, name_ar text NOT NULL, archived_at timestamptz);
    CREATE TEMP TABLE shift_type (id text PRIMARY KEY, legal_entity_id text NOT NULL, site_id text, code text NOT NULL, name_ar text NOT NULL, retired_at timestamptz);
    CREATE UNIQUE INDEX shift_type_code_live ON shift_type (legal_entity_id, COALESCE(site_id, ''), code) WHERE retired_at IS NULL;
  `)
  if (withDuplicate) {
    await client.query(`INSERT INTO job_title (id, legal_entity_id, code, name_ar) VALUES ('jt1','le1','A','اسم'), ('jt2','le1','B',' اسم ')`)
  } else {
    await client.query(`
      INSERT INTO job_title (id, legal_entity_id, code, name_ar) VALUES ('jt1','le1','A','فني');
      INSERT INTO contract_type (id, code, name_ar) VALUES ('ct1','A','مؤقت');
      INSERT INTO bank (id, code, name_ar) VALUES ('b1','A','بنك');
      INSERT INTO allowance_type (id, code, name_ar) VALUES ('at1','A','بدل');
      INSERT INTO settlement_category (id, code, name_ar) VALUES ('sc1','A','تسوية');
      INSERT INTO non_labor_kind (id, code, name_ar) VALUES ('nl1','A','معدات');
      INSERT INTO exchange_house (id, code, name_ar) VALUES ('eh1','A','صرافة');
      INSERT INTO shift_type (id, legal_entity_id, site_id, code, name_ar) VALUES ('st1','le1',NULL,'A','مناوبة');
    `)
  }
  return client
}

afterEach(async () => {
  if (client) {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
    client = undefined
  }
})

describe('migration 1230 · name-only lookup and shift types', () => {
  it('executes the real migration against the old shape, drops only the planned columns, and guards catalogue/site names', async () => {
    const db = await beginPreMigrationShape()
    await db.query(migration)
    await db.query('SAVEPOINT shift_name_guard_probe')
    await expect(
      db.query(`INSERT INTO shift_type (id, legal_entity_id, site_id, name_ar) VALUES ('st2','le1','site1','مناوبة')`),
    ).rejects.toMatchObject({ code: '23505', constraint: 'shift_type_name_live' })
    await db.query('ROLLBACK TO SAVEPOINT shift_name_guard_probe')
    const { rows } = await db.query<{ code_columns: number }>(`
      SELECT count(*)::int AS code_columns FROM pg_attribute
       WHERE attrelid = ANY(ARRAY[
         'pg_temp.job_title'::regclass, 'pg_temp.contract_type'::regclass, 'pg_temp.bank'::regclass,
         'pg_temp.allowance_type'::regclass, 'pg_temp.settlement_category'::regclass,
         'pg_temp.non_labor_kind'::regclass, 'pg_temp.exchange_house'::regclass, 'pg_temp.shift_type'::regclass
       ]) AND attname = 'code' AND NOT attisdropped
    `)
    expect(rows[0]?.code_columns).toBe(0)
  })

  it('raises before changing the schema when live job titles have ambiguous normalized names', async () => {
    const db = await beginPreMigrationShape(true)
    await expect(db.query(migration)).rejects.toThrow(/duplicate live Arabic name/)
  })
})
