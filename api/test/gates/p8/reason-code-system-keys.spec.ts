import { expect, it } from 'vitest'
import { ensureReservedReasons, RESERVED_REASON_DEFINITIONS } from '../../../src/kernel/audit/reserved-reasons.js'
import { ownerPool } from '../../setup.js'

it('reconciles reserved keys for every entity after migration and removes the user code column', async () => {
  const pool = ownerPool()
  const entities = await pool.query<{ id: string }>('SELECT id FROM legal_entity ORDER BY id')
  expect(entities.rows.length).toBeGreaterThan(0)
  for (const entity of entities.rows) await ensureReservedReasons(pool, entity.id)

  const columns = await pool.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'reason_code'`,
  )
  const columnNames = new Set(columns.rows.map((row) => row.column_name))
  expect(columnNames.has('system_key')).toBe(true)
  expect(columnNames.has('code')).toBe(false)

  const installed = await pool.query<{ legal_entity_id: string; system_key: string; name_ar: string }>(
    `SELECT legal_entity_id, system_key, name_ar FROM reason_code
      WHERE system_key IS NOT NULL AND retired_at IS NULL ORDER BY legal_entity_id, system_key`,
  )
  expect(installed.rows.length).toBeGreaterThan(0)
  for (const entity of entities.rows) {
    const actual = installed.rows.filter((row) => row.legal_entity_id === entity.id)
      expect(actual.map((row) => row.system_key).toSorted()).toEqual(
      RESERVED_REASON_DEFINITIONS.map((reason) => reason.key).toSorted(),
    )
    expect(actual.every((row) => row.name_ar.trim().length > 0)).toBe(true)
  }

  const suspenseColumns = await pool.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'suspense_balance'`,
  )
  expect(suspenseColumns.rows.some((row) => row.column_name === 'reason_code_id')).toBe(true)
})
