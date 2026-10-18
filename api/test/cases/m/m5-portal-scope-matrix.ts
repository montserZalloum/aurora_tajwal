import { describe, expect, it } from 'vitest'
import { createAuthService, type Principal } from '../../../src/kernel/iam/index.js'
import {
  PERMISSION_MATRIX,
  ROLE_REALM,
  allowedPermissions,
  type PermissionRow,
} from '../../authz/matrix.js'
import {
  MATRIX_SHARDS,
  permissionRowsForShard,
  type MatrixShardName,
} from '../../authz/matrix-shards.js'

const isPortalScopeRow = (row: PermissionRow): boolean =>
  ROLE_REALM[row.role] === 'external' ||
  row.permission.startsWith('portals.') ||
  row.permission.startsWith('workflow.')

export const PORTAL_SCOPE_ROWS = PERMISSION_MATRIX.filter(isPortalScopeRow)
// 700 since E2E-R02-003: the two identity.allowance.* codes × the two external roles (all deny).
// 728 since phase 8: its fourteen reporting.* / payroll.opening_balance.* / audit.override.migrate
// codes × the two external roles (all deny); the reporting.* rows run in the `reporting` shard.
// 726 since phase 3 retired the payment-gate override permission.
// 730 since PD-772: payroll.leave.correct and payroll.leave.correct_approve × both external
// roles (all deny), covering correction proposals and decisions in the portal-scope matrix.
const EXPECTED_PORTAL_SCOPE_ROW_COUNT = 730

export function portalScopeRowsForShard(shard: MatrixShardName): PermissionRow[] {
  return permissionRowsForShard(shard).filter(isPortalScopeRow)
}

function rowKey(row: PermissionRow): string {
  return `${row.role}|${row.permission}`
}

/** Fail at module load if a module-prefix change leaves a portal-scope row untested or repeated. */
export function assertPortalScopeShardCoverage(): void {
  if (PORTAL_SCOPE_ROWS.length !== EXPECTED_PORTAL_SCOPE_ROW_COUNT) {
    throw new Error(
      `M5 portal-scope matrix changed size: expected ${EXPECTED_PORTAL_SCOPE_ROW_COUNT}, found ${PORTAL_SCOPE_ROWS.length}`,
    )
  }
  const expected = new Set(PORTAL_SCOPE_ROWS.map(rowKey))
  const assigned = MATRIX_SHARDS.flatMap((shard) => portalScopeRowsForShard(shard.name))
  const counts = new Map<string, number>()
  for (const row of assigned) counts.set(rowKey(row), (counts.get(rowKey(row)) ?? 0) + 1)

  const missing = [...expected].filter((key) => counts.get(key) !== 1)
  const extra = [...counts.keys()].filter((key) => !expected.has(key))
  if (assigned.length !== PORTAL_SCOPE_ROWS.length || missing.length > 0 || extra.length > 0) {
    throw new Error(
      `M5 portal-scope shard coverage failed: ${missing.length} missing/duplicated, ${extra.length} extra rows`,
    )
  }
}

assertPortalScopeShardCoverage()

/** Register the pure M5 permission rows in the same stable module-prefix shards as the authz suite. */
export function registerPortalScopeMatrixShard(shard: MatrixShardName): void {
  const rows = portalScopeRowsForShard(shard)
  describe(`M5 §1 portal-scope matrix · ${shard} (${rows.length} rows)`, () => {
    it.each(rows)('$role × $permission → $expect', ({ role, permission, expect: outcome }) => {
      // `can()` is synchronous and uses a hand-built principal, so these rows need no DB fixtures.
      const principal: Principal = {
        userAccountId: `M5-${role}`,
        realm: ROLE_REALM[role],
        roles: [role],
        permissions: allowedPermissions(role),
        legalEntityId: 'LE-M5',
      }
      expect(createAuthService().can(principal, permission)).toBe(outcome === 'allow')
    })
  })
}
