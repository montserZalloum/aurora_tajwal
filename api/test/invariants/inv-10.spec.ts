import { describe, expect, it } from 'vitest'
import { appRolePool, businessTables, ownerPool } from '../setup.js'

/**
 * INV-10 — "no hard delete anywhere in the system".
 *
 * Asserted the way PRD §8.1 requires: by attempting the violation as the role the
 * API actually runs as, and showing the database refuses. Not by grepping for the
 * word DELETE, which only proves nobody has written one yet.
 *
 * Two layers:
 *   every business table  no DELETE, no TRUNCATE. Archival is a status column.
 *   append-only tables    additionally no UPDATE. audit_event,
 *                         exception_ledger_entry and resolution_trace record what
 *                         happened; a row that can be edited afterwards is not a
 *                         record of what happened.
 */

const APPEND_ONLY = ['audit_event', 'exception_ledger_entry', 'resolution_trace']
const INSUFFICIENT_PRIVILEGE = '42501'

describe('INV-10 · the application role cannot delete', () => {
  it('has no DELETE grant on any business table', async () => {
    const tables = await businessTables()
    expect(tables.length, 'the schema should not be empty').toBeGreaterThan(10)

    const pool = appRolePool()
    try {
      const granted: string[] = []
      for (const table of tables) {
        const { rows } = await pool.query<{ ok: boolean }>(
          'SELECT has_table_privilege(current_user, $1, $2) AS ok',
          [table, 'DELETE'],
        )
        if (rows[0]?.ok) granted.push(table)
      }
      expect(granted, 'tables the app role may DELETE from').toEqual([])
    } finally {
      await pool.end()
    }
  })

  it('has no TRUNCATE grant either — the obvious way around DELETE', async () => {
    const tables = await businessTables()
    const pool = appRolePool()
    try {
      const granted: string[] = []
      for (const table of tables) {
        const { rows } = await pool.query<{ ok: boolean }>(
          'SELECT has_table_privilege(current_user, $1, $2) AS ok',
          [table, 'TRUNCATE'],
        )
        if (rows[0]?.ok) granted.push(table)
      }
      expect(granted).toEqual([])
    } finally {
      await pool.end()
    }
  })

  it('raises insufficient_privilege when a DELETE is actually attempted', async () => {
    const pool = appRolePool()
    try {
      await expect(pool.query('DELETE FROM legal_entity')).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
      await expect(pool.query('DELETE FROM rule_set')).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
      await expect(pool.query('DELETE FROM user_account')).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
    } finally {
      await pool.end()
    }
  })

  it('cannot create its own tables to work around the grants', async () => {
    const pool = appRolePool()
    try {
      await expect(pool.query('CREATE TABLE escape_hatch (id TEXT)')).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
    } finally {
      await pool.end()
    }
  })
})

describe('INV-10 · append-only tables cannot be updated', () => {
  it.each(APPEND_ONLY)('has no UPDATE grant on %s', async (table) => {
    const pool = appRolePool()
    try {
      const { rows } = await pool.query<{ update: boolean; insert: boolean; select: boolean }>(
        `SELECT has_table_privilege(current_user, $1, 'UPDATE') AS update,
                has_table_privilege(current_user, $1, 'INSERT') AS insert,
                has_table_privilege(current_user, $1, 'SELECT') AS select`,
        [table],
      )
      expect(rows[0]?.update, `${table} must not be updatable`).toBe(false)
      // …while insert and select still work, which is what makes the missing UPDATE
      // a deliberate policy rather than a broken grant.
      expect(rows[0]?.insert, `${table} must accept inserts`).toBe(true)
      expect(rows[0]?.select, `${table} must be readable`).toBe(true)
    } finally {
      await pool.end()
    }
  })

  it('raises insufficient_privilege when an audit row is edited', async () => {
    await ownerPool().query(
      `INSERT INTO audit_event (id, at, entity_type, entity_id, action, actor_id)
       VALUES ('01AUDITPROBE0000000000000A', now(), 'legal_entity', 'x', 'create', 'seed')`,
    )
    const pool = appRolePool()
    try {
      await expect(
        pool.query("UPDATE audit_event SET action = 'update' WHERE entity_id = 'x'"),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      await expect(pool.query("DELETE FROM audit_event WHERE entity_id = 'x'")).rejects.toMatchObject(
        { code: INSUFFICIENT_PRIVILEGE },
      )
    } finally {
      await pool.end()
    }
  })

  it('does not let the application role write rule templates', async () => {
    // A template created at runtime is a free formula wearing a template's clothes
    // (PRD §4.3: layer 3 is enumerated, never a free formula).
    const pool = appRolePool()
    try {
      const { rows } = await pool.query<{ insert: boolean; update: boolean }>(
        `SELECT has_table_privilege(current_user, 'rule_template', 'INSERT') AS insert,
                has_table_privilege(current_user, 'rule_template', 'UPDATE') AS update`,
      )
      expect(rows[0]?.insert).toBe(false)
      expect(rows[0]?.update).toBe(false)
    } finally {
      await pool.end()
    }
  })
})
