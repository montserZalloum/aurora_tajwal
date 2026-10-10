import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { afterEach, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const migrationUrl = new URL('../../../db/migrations/1250_billing_catalogue_series.sql', import.meta.url)

describe('1250 billing catalogue series migration', () => {
  let client: PoolClient | undefined

  afterEach(async () => {
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
      client = undefined
    }
  })

  async function startScratch(): Promise<PoolClient> {
    client = await ownerPool().connect()
    await client.query('BEGIN')
    const schema = `l6_migration_${randomUUID().replaceAll('-', '')}`
    await client.query(`CREATE SCHEMA "${schema}"`)
    await client.query(`SET LOCAL search_path TO "${schema}", public`)
    await client.query(`
      CREATE TABLE legal_entity (id text PRIMARY KEY);
      CREATE TABLE commercial_contract (id text PRIMARY KEY);
      CREATE TABLE invoice_template (
        id text PRIMARY KEY, legal_entity_id text NOT NULL REFERENCES legal_entity(id),
        code text NOT NULL, commercial_contract_id text REFERENCES commercial_contract(id),
        name_ar text NOT NULL, layout jsonb NOT NULL DEFAULT '{}', valid_from date NOT NULL,
        valid_to date, created_by text, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT invoice_template_code_version UNIQUE (legal_entity_id, code, valid_from)
      );
      CREATE TABLE non_labor_item (
        id text PRIMARY KEY, legal_entity_id text NOT NULL REFERENCES legal_entity(id),
        commercial_contract_id text NOT NULL REFERENCES commercial_contract(id), code text NOT NULL,
        description_ar text NOT NULL, kind_id text NOT NULL, uom text NOT NULL,
        unit_rate numeric NOT NULL DEFAULT 1, cost_rate numeric, valid_from date NOT NULL,
        valid_to date, retired_at timestamptz, created_by text, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX non_labor_item_code_live
        ON non_labor_item (commercial_contract_id, code) WHERE retired_at IS NULL;
      CREATE TABLE audit_event (
        entity_type text NOT NULL, entity_id text NOT NULL, action text NOT NULL,
        reason_code_id text
      );
      INSERT INTO legal_entity VALUES ('e');
      INSERT INTO commercial_contract VALUES ('c1'), ('c2');
    `)
    return client
  }

  async function applyMigration(db: PoolClient): Promise<void> {
    await db.query(await readFile(migrationUrl, 'utf8'))
  }

  it('applies the real migration SQL to pre-migration tables and backfills deterministic chains', async () => {
    const db = await startScratch()
    await db.query(`
      INSERT INTO invoice_template (id, legal_entity_id, code, commercial_contract_id, name_ar, valid_from, valid_to)
      VALUES ('t1', 'e', 'template-code', 'c1', 'قالب واحد', '2026-01-01', '2026-02-01'),
             ('t2', 'e', 'template-code', 'c1', 'قالب واحد', '2026-02-01', NULL),
             ('t3', 'e', 'template-next', 'c1', 'قالب آخر', '2026-01-01', NULL);
      INSERT INTO non_labor_item
        (id, legal_entity_id, commercial_contract_id, code, description_ar, kind_id, uom,
         valid_from, valid_to, retired_at)
      VALUES ('v1', 'e', 'c1', 'old-code', 'وصف أ', 'kind', 'unit', '2026-01-01', '2026-02-01', now()),
             ('v2', 'e', 'c1', 'old-code', 'وصف أ', 'kind', 'unit', '2026-02-01', '2026-03-01', now()),
             ('v3', 'e', 'c1', 'old-code', 'وصف أ', 'kind', 'unit', '2026-03-01', '2026-04-01', now()),
             ('v4', 'e', 'c1', 'old-code', 'وصف أ', 'kind', 'unit', '2026-04-01', '2026-05-01', now()),
             ('v5', 'e', 'c1', 'old-code', 'وصف أ', 'kind', 'unit', '2026-06-01', NULL, NULL);
      INSERT INTO audit_event VALUES ('non_labor_item', 'v3', 'archive', 'retire-reason');
    `)
    await applyMigration(db)

    const templates = await db.query<{ id: string; series_id: string }>(
      'SELECT id, series_id FROM invoice_template ORDER BY id',
    )
    expect(templates.rows).toEqual([
      { id: 't1', series_id: 'its_t1' },
      { id: 't2', series_id: 'its_t1' },
      { id: 't3', series_id: 'its_t3' },
    ])
    const items = await db.query<{ id: string; series_id: string }>(
      'SELECT id, series_id FROM non_labor_item ORDER BY id',
    )
    expect(items.rows).toHaveLength(5)
    expect(items.rows[0]?.series_id).toBe(items.rows[1]?.series_id)
    expect(items.rows[1]?.series_id).toBe(items.rows[2]?.series_id)
    expect(items.rows[2]?.series_id).not.toBe(items.rows[3]?.series_id)
    expect(items.rows[3]?.series_id).not.toBe(items.rows[4]?.series_id)
    const indexes = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() ORDER BY indexname`,
    )
    expect(indexes.rows.map((row) => row.indexname)).toContain('non_labor_item_one_live_name')
    expect(indexes.rows.map((row) => row.indexname)).toContain('invoice_template_one_live_name')
  })

  it('raises from the real migration for ambiguous template owners and duplicate live names', async () => {
    const db = await startScratch()
    const migration = await readFile(migrationUrl, 'utf8')
    await db.query(`
      INSERT INTO invoice_template (id, legal_entity_id, code, commercial_contract_id, name_ar, valid_from)
      VALUES ('t1', 'e', 'shared-code', 'c1', 'اسم', '2026-01-01'),
             ('t2', 'e', 'shared-code', 'c2', 'اسم', '2026-02-01');
    `)
    await expect(db.query(migration)).rejects.toThrow(/invoice_template series backfill blocked/)
  })

  it('raises from the real migration for duplicate live descriptions across non-labor series', async () => {
    const db = await startScratch()
    const migration = await readFile(migrationUrl, 'utf8')
    await db.query(`
      INSERT INTO non_labor_item
        (id, legal_entity_id, commercial_contract_id, code, description_ar, kind_id, uom, valid_from)
      VALUES ('v1', 'e', 'c1', 'code-a', 'الوصف نفسه', 'kind', 'unit', '2026-01-01'),
             ('v2', 'e', 'c1', 'code-b', ' الوصف نفسه ', 'kind', 'unit', '2026-01-01');
    `)
    await expect(db.query(migration)).rejects.toThrow(/non_labor_item name backfill blocked/)
  })

  it('raises from the real migration for duplicate live template names across series', async () => {
    const db = await startScratch()
    const migration = await readFile(migrationUrl, 'utf8')
    await db.query(`
      INSERT INTO invoice_template (id, legal_entity_id, code, commercial_contract_id, name_ar, valid_from)
      VALUES ('t1', 'e', 'code-a', 'c1', 'فاتورة شهرية', '2026-01-01'),
             ('t2', 'e', 'code-b', 'c1', ' فاتورة شهرية ', '2026-01-01');
    `)
    await expect(db.query(migration)).rejects.toThrow(/invoice_template name backfill blocked/)
  })
})
