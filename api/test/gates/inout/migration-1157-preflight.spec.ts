import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const migrationUrl = new URL('../../../db/migrations/1157_remove_legacy_attendance_fields.sql', import.meta.url)

async function runPreflight(client: PoolClient) {
  const migration = await readFile(migrationUrl, 'utf8')
  const preflight = migration.match(/DO \$\$(.*?)\$\$;/s)?.[0]
  if (!preflight) throw new Error('migration 1157 has no preflight DO block')
  await client.query(preflight)
}

describe('WS-G migration 1157 preflight', () => {
  it('accepts split-day clocks where one effective segment supplies the earliest IN and another the latest OUT', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await client.query(`
        CREATE TEMP TABLE attendance_record (
          person_id text, employment_contract_id text, entry_date date,
          times_unknown boolean, manual_in_at timestamptz, manual_out_at timestamptz
        );
        CREATE TEMP TABLE punch_pair (
          person_id text, employment_contract_id text, entry_date date,
          superseded_by_pair_id text, held_by_item_id text, out_at timestamptz, in_at timestamptz
        );
        INSERT INTO attendance_record VALUES
          ('p', 'c', '2026-07-08', false, '2026-07-08 07:00+00', '2026-07-08 16:00+00');
        INSERT INTO punch_pair VALUES
          ('p', 'c', '2026-07-08', NULL, NULL, '2026-07-08 11:00+00', '2026-07-08 07:00+00'),
          ('p', 'c', '2026-07-08', NULL, NULL, '2026-07-08 16:00+00', '2026-07-08 12:00+00');
      `)
      await expect(runPreflight(client)).resolves.toBeUndefined()
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('reports the count of T-6 replacement rows whose stored clocks match no effective segment', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await client.query(`
        CREATE TEMP TABLE attendance_record (
          person_id text, employment_contract_id text, entry_date date,
          times_unknown boolean, manual_in_at timestamptz, manual_out_at timestamptz
        );
        CREATE TEMP TABLE punch_pair (
          person_id text, employment_contract_id text, entry_date date,
          superseded_by_pair_id text, held_by_item_id text, out_at timestamptz, in_at timestamptz
        );
        INSERT INTO attendance_record VALUES
          ('p', 'c', '2026-07-08', false, '2026-07-08 08:00+00', '2026-07-08 16:00+00');
        INSERT INTO punch_pair VALUES
          ('p', 'c', '2026-07-08', NULL, NULL, '2026-07-08 17:00+00', '2026-07-08 09:00+00');
      `)
      await expect(runPreflight(client)).rejects.toThrow(/1 attendance row\(s\).*manual attendance clocks/i)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })
})
