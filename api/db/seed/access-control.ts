import {
  PERMISSIONS,
  ROLE_REALM,
  ROLES,
  SENSITIVE_PERMISSIONS,
  allowedPermissions,
  fieldRowsFor,
  type PermissionCode,
  type RoleCode,
} from '../../test/authz/matrix.js'
import { appPool } from '../../src/platform/db/pool.js'
import { seedId } from './ids.js'

/**
 * `role`, `permission`, `role_permission`, `field_visibility` (spec §6 items 2–4,
 * 11) — all four generated from `api/test/authz/matrix.ts`, DATA, never re-typed
 * here. That is the whole point of the matrix living where a spec can import it
 * too: a permission added to the grid without a matching seed row is a permission
 * `matrix*.spec.ts` catches, not one an operator discovers in production.
 */

const ROLE_ID = (code: RoleCode) => seedId('role', code)
const PERMISSION_ID = (code: PermissionCode) => seedId('permission', code)

/** PRD §5.8's Arabic names, in the order `ROLES` lists them. */
const ROLE_NAME_AR: Record<RoleCode, string> = {
  super_admin: 'مدير النظام',
  project_manager: 'مدير المشروع',
  site_manager: 'مدير الموقع',
  site_supervisor: 'مشرف الموقع',
  department_head: 'رئيس القسم',
  hr: 'الموارد البشرية',
  payroll_accountant: 'محاسب رواتب',
  external_client_rep: 'ممثل العميل',
  // Phase 1's two additions, named as the customer's own user list names them
  // (packages/seed-data USERS): مدقّق داخلي and مدخلة بيانات.
  internal_auditor: 'مدقّق داخلي',
  data_entry: 'مدخل بيانات',
  // Phase 6's two additions (PD-454, spec §1.2, §2.10).
  external_client_admin: 'مدير حسابات العميل',
  employee_self_service: 'الخدمة الذاتية للموظف',
}

export async function seedRoles(): Promise<void> {
  const pool = appPool()
  for (const code of ROLES) {
    await pool.query(
      `INSERT INTO role (id, code, name_ar, realm, is_system)
       VALUES ($1, $2, $3, $4, true)
       ON CONFLICT (id) DO NOTHING`,
      [ROLE_ID(code), code, ROLE_NAME_AR[code], ROLE_REALM[code]],
    )
  }
}

export async function seedPermissions(): Promise<void> {
  const pool = appPool()
  const sensitive = new Set<string>(SENSITIVE_PERMISSIONS)
  for (const code of PERMISSIONS) {
    const [module, entity, action] = code.split('.')
    await pool.query(
      `INSERT INTO permission (id, code, module, entity, action, is_sensitive)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [PERMISSION_ID(code), code, module, entity, action, sensitive.has(code)],
    )
  }
}

/** `role_permission`: every `allow` cell of the matrix, and nothing a role was denied. */
export async function seedRolePermissions(): Promise<void> {
  const pool = appPool()
  for (const role of ROLES) {
    for (const permission of allowedPermissions(role)) {
      await pool.query(
        `INSERT INTO role_permission (role_id, permission_id)
         VALUES ($1, $2)
         ON CONFLICT (role_id, permission_id) DO NOTHING`,
        [ROLE_ID(role), PERMISSION_ID(permission)],
      )
    }
  }
}

/**
 * `field_visibility` (spec §1.3, §6 item 11): every `(role, sensitive field)` cell
 * of `FIELD_MATRIX`, seeded for the phase-1 and phase-5 entities before either
 * exists — PD-25's fail-open default only stays safe while the matrix it is
 * guarded by is complete.
 */
export async function seedFieldVisibility(): Promise<void> {
  const pool = appPool()
  for (const role of ROLES) {
    for (const field of fieldRowsFor(role)) {
      await pool.query(
        `INSERT INTO field_visibility (role_id, entity, field, visibility)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (role_id, entity, field) DO NOTHING`,
        [ROLE_ID(role), field.entity, field.field, field.expect],
      )
    }
  }
}

export { ROLE_ID }
