import { describe, expect, it } from 'vitest'
import { FIELD_MATRIX, PERMISSIONS, PERMISSION_MATRIX, ROLES } from './matrix.js'
import { fieldRowsForShard, MATRIX_SHARDS, permissionRowsForShard } from './matrix-shards.js'

describe('the authorisation matrix shards are complete', () => {
  it('states every role against every permission exactly once', () => {
    expect(PERMISSION_MATRIX).toHaveLength(ROLES.length * PERMISSIONS.length)
    const seen = new Set(PERMISSION_MATRIX.map((row) => `${row.role}|${row.permission}`))
    expect(seen.size, 'a duplicated pair means one of the two is never asserted').toBe(
      PERMISSION_MATRIX.length,
    )

    // A row with no matching prefix is an uncovered authorization decision; overlapping
    // prefixes duplicate a case. Count rows instead of comparing sets so either fails.
    const permissionAssignments = new Map<string, number>()
    const fieldAssignments = new Map<string, number>()
    for (const shard of MATRIX_SHARDS) {
      for (const row of permissionRowsForShard(shard.name)) {
        const key = `${row.role}|${row.permission}`
        permissionAssignments.set(key, (permissionAssignments.get(key) ?? 0) + 1)
      }
      for (const row of fieldRowsForShard(shard.name)) {
        const key = `${row.role}|${row.entity}|${row.field}`
        fieldAssignments.set(key, (fieldAssignments.get(key) ?? 0) + 1)
      }
    }

    for (const row of PERMISSION_MATRIX) {
      const key = `${row.role}|${row.permission}`
      expect(permissionAssignments.get(key), `permission row ${key} must be in one shard`).toBe(1)
    }
    for (const row of FIELD_MATRIX) {
      const key = `${row.role}|${row.entity}|${row.field}`
      expect(fieldAssignments.get(key), `field row ${key} must be in one shard`).toBe(1)
    }

    expect(permissionAssignments.size).toBe(PERMISSION_MATRIX.length)
    expect(fieldAssignments.size).toBe(FIELD_MATRIX.length)
  })
})
