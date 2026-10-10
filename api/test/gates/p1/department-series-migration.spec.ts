import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

const migration = (name: string) => readFile(new URL(`../../../db/migrations/${name}`, import.meta.url), 'utf8')

async function expectDatabaseRefusal(
  client: PoolClient,
  sql: string,
  expected: { code: string; constraint: string },
) {
  await client.query('SAVEPOINT expected_refusal')
  let actual: unknown
  try { await client.query(sql) } catch (error) { actual = error }
  await client.query('ROLLBACK TO SAVEPOINT expected_refusal')
  expect(actual).toMatchObject(expected)
}

describe('1260/1269 · department series migration', () => {
  it('runs the actual migrations against the old schema and enforces series/name guards', async () => {
    const [seriesSql, dropCodeSql] = await Promise.all([
      migration('1260_department_series.sql'),
      migration('1269_department_drop_code.sql'),
    ])
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query("SET LOCAL search_path = pg_temp, public")
      await client.query(`CREATE TEMP TABLE site (id text PRIMARY KEY) ON COMMIT DROP`)
      await client.query(`CREATE TEMP TABLE department (
        id text PRIMARY KEY, site_id text NOT NULL REFERENCES site(id), code text NOT NULL,
        name_ar text NOT NULL, opened_on date NOT NULL, closed_on date,
        CONSTRAINT department_no_overlap EXCLUDE USING gist
          (site_id WITH =, code WITH =, daterange(opened_on, closed_on, '[)') WITH &&)
      ) ON COMMIT DROP`)
      await client.query(`INSERT INTO site VALUES ('CEM'), ('OTHER')`)
      await client.query(`INSERT INTO department (id, site_id, code, name_ar, opened_on, closed_on) VALUES
        ('series-old', 'CEM', 'TEST-REOPEN', 'اختبار سلسلة', '2025-01-01', '2026-06-30'),
        ('series-new', 'CEM', 'TEST-REOPEN', 'اختبار سلسلة', '2026-07-01', NULL),
        ('shrd', 'CEM', 'CEM-SHRD', 'التشدير', '2026-01-01', '2026-06-30'),
        ('wash', 'CEM', 'CEM-WASH', 'الغسيل', '2026-01-01', '2026-04-30'),
        ('suct', 'CEM', 'CEM-SUCT', 'الشافطة', '2026-01-01', NULL)`)
      const cementraCounts = await client.query<{ code: string; row_count: string }>(
        `SELECT code, count(*)::text AS row_count FROM department WHERE code IN ('CEM-SHRD','CEM-WASH') GROUP BY code ORDER BY code`,
      )
      expect(cementraCounts.rows).toEqual([
        { code: 'CEM-SHRD', row_count: '1' },
        { code: 'CEM-WASH', row_count: '1' },
      ])

      await client.query(seriesSql)
      await client.query('SAVEPOINT name_preflight')
      await client.query(`INSERT INTO department (id, site_id, code, name_ar, opened_on, closed_on, series_id) VALUES
        ('bad-a', 'CEM', 'BAD-A', 'اسم مكرر', '2026-01-01', NULL, 'bad-a'),
        ('bad-b', 'CEM', 'BAD-B', ' اسم مكرر ', '2026-02-01', NULL, 'bad-b')`)
      let preflightError: unknown
      try { await client.query(dropCodeSql) } catch (error) { preflightError = error }
      expect(preflightError).toMatchObject({ code: '23514', constraint: 'department_live_name_no_overlap' })
      await client.query('ROLLBACK TO SAVEPOINT name_preflight')
      await client.query(dropCodeSql)

      const { rows } = await client.query<{ id: string; series_id: string; opened_on: string; closed_on: string | null }>(
        `SELECT id, series_id, opened_on::text AS opened_on, closed_on::text AS closed_on
           FROM department ORDER BY opened_on, id`,
      )
      expect(rows).toHaveLength(5)
      expect(rows.map(({ id, series_id }) => [id, series_id])).toEqual([
        ['series-old', 'series-old'], ['shrd', 'shrd'], ['suct', 'suct'], ['wash', 'wash'], ['series-new', 'series-old'],
      ])
      // Seed/dev hold one row each for CEM-SHRD and CEM-WASH, opened with the client contract and closed at the evidenced dates.
      expect(rows.find((row) => row.id === 'shrd')).toMatchObject({ opened_on: '2026-01-01', closed_on: '2026-06-30' })
      expect(rows.find((row) => row.id === 'wash')).toMatchObject({ opened_on: '2026-01-01', closed_on: '2026-04-30' })

      await client.query(`INSERT INTO department (id, site_id, name_ar, opened_on) VALUES ('default-series', 'CEM', 'جديد', '2027-01-01')`)
      const defaultSeries = await client.query<{ series_id: string }>(`SELECT series_id FROM department WHERE id='default-series'`)
      expect(defaultSeries.rows[0]?.series_id).toBe('default-series')

      await expectDatabaseRefusal(client, `INSERT INTO department (id, site_id, series_id, name_ar, opened_on)
        VALUES ('cross-site', 'OTHER', 'series-old', 'خارج الموقع', '2027-01-01')`,
      { code: '23514', constraint: 'department_series_site_guard' })
      await expectDatabaseRefusal(client, `INSERT INTO department (id, site_id, series_id, name_ar, opened_on)
        VALUES ('series-overlap', 'CEM', 'series-old', 'تداخل السلسلة', '2026-06-01')`,
      { code: '23P01', constraint: 'department_series_no_overlap' })
      await expectDatabaseRefusal(client, `INSERT INTO department (id, site_id, series_id, name_ar, opened_on)
        VALUES ('name-overlap', 'CEM', 'other-series', ' التشدير ', '2026-06-01')`,
      { code: '23P01', constraint: 'department_live_name_no_overlap' })
      await client.query('ROLLBACK')
    } finally {
      client.release()
    }
  })
})
