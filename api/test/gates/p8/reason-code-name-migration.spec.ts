import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const MIGRATION_PATH = fileURLToPath(new URL('../../../db/migrations/0852_corpus_manual_cell_reason_name.sql', import.meta.url))

const SEEDED_NAME = 'خلية يدوية من ملف العميل'

it('0852 renames only the original RC-P04 name and preserves an owner-edited name', async () => {
  const pool = ownerPool()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SET LOCAL search_path = pg_temp, public')
    await client.query(`CREATE TEMP TABLE reason_code (
      id TEXT PRIMARY KEY, legal_entity_id TEXT NOT NULL, domain TEXT NOT NULL,
      code TEXT NOT NULL, name_ar TEXT NOT NULL
    )`)
    await client.query(`INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar) VALUES
      ('0852-original', 'entity-a', 'payroll', 'RC-P04', 'خلية يدوية من ملف العميل — corpus_manual_cell'),
      ('0852-owner-edit', 'entity-a', 'payroll', 'RC-P04', 'اسم السبب الذي حرره مالك الكتالوج'),
      ('0852-other-domain', 'entity-a', 'attendance_correction', 'RC-P04', 'خلية يدوية من ملف العميل — corpus_manual_cell')`)
    await client.query(await readFile(MIGRATION_PATH, 'utf8'))
    const { rows } = await client.query<{ id: string; name_ar: string }>(
      'SELECT id, name_ar FROM reason_code ORDER BY id',
    )
    expect(rows).toEqual([
      { id: '0852-original', name_ar: SEEDED_NAME },
      { id: '0852-other-domain', name_ar: 'خلية يدوية من ملف العميل — corpus_manual_cell' },
      { id: '0852-owner-edit', name_ar: 'اسم السبب الذي حرره مالك الكتالوج' },
    ])
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})
