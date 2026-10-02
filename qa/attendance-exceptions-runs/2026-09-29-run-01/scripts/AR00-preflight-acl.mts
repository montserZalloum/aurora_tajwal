import fs from 'node:fs'
import { FIELD_MATRIX, PERMISSION_MATRIX, PERMISSIONS, ROLES, SENSITIVE_PERMISSIONS } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/api/test/authz/matrix.ts'
import { loadConfig, assertGuardedDatabase, readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'
const config = loadConfig()
assertGuardedDatabase(config)

function read(name: string, query: string): string[] {
  fs.writeFileSync(`${runDir}/scripts/AR00-acl-${name}.sql`, `${query};\n`, { encoding: 'utf8', mode: 0o600 })
  const result = readonlyQuery(query, { name: `AR00 ACL ${name}`, config })
  fs.writeFileSync(`${runDir}/data/AR00-acl-${name}-readonly-verification.txt`, `${result.result}${result.result ? '\n' : ''}`, { encoding: 'utf8', mode: 0o600 })
  fs.unlinkSync(result.path)
  return result.result.split(/\r?\n/).filter(Boolean)
}

const dbRoles = read('roles', 'SELECT code FROM role ORDER BY code')
const dbPermissions = read('permissions', 'SELECT code || \'|\' || is_sensitive::text FROM permission ORDER BY code')
const dbRolePermissions = read('role-permissions', 'SELECT r.code || \'|\' || p.code FROM role_permission rp JOIN role r ON r.id = rp.role_id JOIN permission p ON p.id = rp.permission_id ORDER BY r.code, p.code')
const dbFieldVisibility = read('field-visibility', 'SELECT r.code || \'|\' || fv.entity || \'|\' || fv.field || \'|\' || fv.visibility FROM field_visibility fv JOIN role r ON r.id = fv.role_id ORDER BY r.code, fv.entity, fv.field')
const dbActors = read('actors', "SELECT ua.login || '|' || r.code FROM user_role ur JOIN user_account ua ON ua.id = ur.user_account_id JOIN role r ON r.id = ur.role_id WHERE ua.login IN ('U-104', 'U-133') AND ur.valid_from <= DATE '2026-09-29' AND (ur.valid_to IS NULL OR DATE '2026-09-29' < ur.valid_to) ORDER BY ua.login, r.code")

const expectedRoles = [...ROLES].sort()
const sensitivePermissions = new Set<string>(SENSITIVE_PERMISSIONS)
const expectedPermissions = PERMISSIONS.map((code) => `${code}|${sensitivePermissions.has(code)}`).sort()
const expectedRolePermissions = PERMISSION_MATRIX.filter((row) => row.expect === 'allow').map((row) => `${row.role}|${row.permission}`).sort()
const expectedFieldVisibility = FIELD_MATRIX.map((row) => `${row.role}|${row.entity}|${row.field}|${row.expect}`).sort()

function diff(expected: string[], actualRows: string[]): { missing: string[]; extra: string[] } {
  const actual = new Set(actualRows)
  const expectedSet = new Set(expected)
  return {
    missing: expected.filter((value) => !actual.has(value)),
    extra: actualRows.filter((value) => !expectedSet.has(value)),
  }
}

const rolesDiff = diff(expectedRoles, dbRoles)
const permissionsDiff = diff(expectedPermissions, dbPermissions)
const rolePermissionsDiff = diff(expectedRolePermissions, dbRolePermissions)
const fieldVisibilityDiff = diff(expectedFieldVisibility, dbFieldVisibility)
const required = [
  'hr|identity.person.read', 'hr|identity.contract.read', 'hr|identity.contract.amend',
  'hr|identity.allowance.read', 'hr|identity.allowance.manage',
  'payroll_accountant|attendance.attendance_record.read', 'payroll_accountant|payroll.run.compute',
  'payroll_accountant|payroll.run.read', 'payroll_accountant|payroll.payslip.read',
  'payroll_accountant|payroll.settlement.read', 'payroll_accountant|payroll.settlement.assemble',
  'payroll_accountant|payroll.settlement.settle', 'payroll_accountant|disbursement.instruction.read',
]
const actualGrantSet = new Set(dbRolePermissions)
const missingRequired = required.filter((grant) => !actualGrantSet.has(grant))
const fullExact = !rolesDiff.missing.length && !rolesDiff.extra.length && !permissionsDiff.missing.length && !permissionsDiff.extra.length && !rolePermissionsDiff.missing.length && !rolePermissionsDiff.extra.length && !fieldVisibilityDiff.missing.length && !fieldVisibilityDiff.extra.length
const lines = [
  'matrix_source=wt-qp1/api/test/authz/matrix.ts',
  `matrix_roles=${ROLES.length};db_roles=${dbRoles.length}`,
  `matrix_permissions=${PERMISSIONS.length};db_permissions=${dbPermissions.length}`,
  `matrix_allowed_role_permission_pairs=${expectedRolePermissions.length};db_role_permission_pairs=${dbRolePermissions.length}`,
  `matrix_field_visibility_rows=${expectedFieldVisibility.length};db_field_visibility_rows=${dbFieldVisibility.length}`,
  `roles_missing=${rolesDiff.missing.join(',') || 'none'}`,
  `roles_extra=${rolesDiff.extra.join(',') || 'none'}`,
  `permissions_missing_or_sensitive_mismatch=${permissionsDiff.missing.join(',') || 'none'}`,
  `permissions_extra_or_sensitive_mismatch=${permissionsDiff.extra.join(',') || 'none'}`,
  `role_permissions_missing=${rolePermissionsDiff.missing.join(',') || 'none'}`,
  `role_permissions_extra=${rolePermissionsDiff.extra.join(',') || 'none'}`,
  `field_visibility_missing=${fieldVisibilityDiff.missing.join(',') || 'none'}`,
  `field_visibility_extra=${fieldVisibilityDiff.extra.join(',') || 'none'}`,
  `active_actor_roles=${dbActors.join(',') || 'none'}`,
  `required_ui_grants_missing=${missingRequired.join(',') || 'none'}`,
  `acl_exact_matrix_match=${fullExact ? 'PASS' : 'FAIL'}`,
  `ui_permissions_ready=${missingRequired.length ? 'NO_STOP_THOSE_STEPS' : 'YES'}`,
]
const output = `${lines.join('\n')}\n`
fs.writeFileSync(`${runDir}/data/AR00-acl-compare.txt`, output, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(output)
