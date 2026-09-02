import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dbConfig } from '../../src/platform/db/config.js'
import { loadMigrations, migrate } from '../../src/platform/db/migrate.js'
import {
  BUSINESS_TIMEZONE,
  asOf,
  excludeOverlap,
  toBusinessDate,
} from '../../src/platform/time.js'
import { appRolePool, ownerPool } from '../setup.js'

const MIGRATIONS = fileURLToPath(new URL('../../db/migrations', import.meta.url))

describe('P0-T02 · database platform', () => {
  it('applied every migration in the directory', async () => {
    // Derived from the directory rather than hard-coded, so adding a migration in a
    // later phase does not fail a test that has nothing to say about it.
    const onDisk = (await loadMigrations(MIGRATIONS)).map((m) => m.name)
    const { rows } = await ownerPool().query<{ name: string }>(
      'SELECT name FROM schema_migration ORDER BY version',
    )
    expect(rows.map((r) => r.name)).toEqual(onDisk)
    expect(onDisk.length).toBeGreaterThanOrEqual(3)
  })

  it('is idempotent — a second run applies nothing', async () => {
    const config = dbConfig()
    const { applied } = await migrate({
      ownerUrl: config.ownerUrl,
      appRole: config.appRole,
      appPassword: config.appPassword,
      dir: MIGRATIONS,
    })
    expect(applied).toEqual([])
  })

  it('installed btree_gist, which every dated table depends on', async () => {
    const { rows } = await ownerPool().query<{ extname: string }>(
      "SELECT extname FROM pg_extension WHERE extname IN ('btree_gist', 'pgcrypto') ORDER BY 1",
    )
    expect(rows.map((r) => r.extname)).toEqual(['btree_gist', 'pgcrypto'])
  })

  it('seeded exactly one default legal entity (third meeting §2.4)', async () => {
    const { rows } = await ownerPool().query<{ code: string; count: string }>(
      'SELECT code, count(*) OVER () AS count FROM legal_entity WHERE is_default',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.code).toBe('TAJWAL')

    await expect(
      ownerPool().query(
        `INSERT INTO legal_entity (id, code, name_ar, is_default)
         VALUES ('00000000000000000000000001', 'SECOND', 'ثانية', true)`,
      ),
    ).rejects.toThrow(/legal_entity_one_default/)
  })

  it('does not grant the application role DELETE on a business table (INV-10)', async () => {
    const pool = appRolePool()
    try {
      await expect(pool.query('DELETE FROM legal_entity')).rejects.toMatchObject({
        code: '42501', // insufficient_privilege
      })
      // …but it can read, which is what makes the absence of DELETE a policy and
      // not a broken connection.
      const { rows } = await pool.query('SELECT code FROM legal_entity')
      expect(rows).toHaveLength(1)
    } finally {
      await pool.end()
    }
  })
})

describe('P0-T02 · time', () => {
  it('computes business dates in Asia/Amman, not the host timezone', () => {
    expect(BUSINESS_TIMEZONE).toBe('Asia/Amman')
    // 2026-05-31 22:30 UTC is already 2026-06-01 in Amman (UTC+3).
    expect(toBusinessDate(new Date('2026-05-31T22:30:00Z'))).toBe('2026-06-01')
    expect(toBusinessDate(new Date('2026-05-31T20:59:00Z'))).toBe('2026-05-31')
  })

  it('produces a half-open as-of predicate', () => {
    expect(asOf()).toBe('valid_from <= $1 AND (valid_to IS NULL OR $1 < valid_to)')
    expect(asOf('r')).toBe('r.valid_from <= $1 AND (r.valid_to IS NULL OR $1 < r.valid_to)')
  })

  it('emits an exclusion constraint the database accepts', async () => {
    await ownerPool().query(`
      CREATE TABLE IF NOT EXISTS overlap_probe (
        id TEXT PRIMARY KEY, subject_id TEXT NOT NULL,
        valid_from DATE NOT NULL, valid_to DATE
      )`)
    try {
      await ownerPool().query(excludeOverlap('overlap_probe', 'subject_id'))
      await ownerPool().query(
        `INSERT INTO overlap_probe VALUES ('a', 's1', '2026-01-01', '2026-06-01')`,
      )
      // Touching at the boundary is fine — the range is [from, to).
      await ownerPool().query(`INSERT INTO overlap_probe VALUES ('b', 's1', '2026-06-01', NULL)`)
      await expect(
        ownerPool().query(`INSERT INTO overlap_probe VALUES ('c', 's1', '2026-03-01', NULL)`),
      ).rejects.toThrow(/overlap_probe_no_overlap/)
    } finally {
      await ownerPool().query('DROP TABLE IF EXISTS overlap_probe')
    }
  })
})
