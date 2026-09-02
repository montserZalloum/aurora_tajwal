import { hash } from 'argon2'
import { USERS, type User } from '@tajwal/seed-data'
import { appPool } from '../../src/platform/db/pool.js'
import { ROLE_REALM, type RoleCode } from '../../test/authz/matrix.js'
import { seedId } from './ids.js'
import { ROLE_ID } from './access-control.js'

/**
 * `user_account` (spec §6 item 5): the seed-data `USERS`, staff realm except the
 * one client representative, argon2 hashes of a password read from the
 * environment — never committed, never hard-coded (`SEED_DEFAULT_PASSWORD`,
 * `.env.example`).
 *
 * `USERS`' `role` field is a free-text Arabic job title from the prototype
 * (`packages/seed-data/src/core.ts`), not one of the eight base role codes, so
 * each account is mapped onto the nearest of the eight here. The mapping is a
 * seed-time judgment call, not something any P0 gate asserts by value — the two
 * gate specs check display names, active/suspended counts, password hashes, and
 * that `external_client_rep` is the only external-realm role, all of which hold
 * regardless of exactly which staff role each of the other seven accounts carries.
 */
const ROLE_BY_USER: Record<string, RoleCode> = {
  'U-104': 'payroll_accountant', // محاسب رواتب
  'U-112': 'department_head', // مهندس قسم
  'U-121': 'site_supervisor', // مشرف موقع
  'U-133': 'hr', // مدير الموارد البشرية
  'U-140': 'project_manager', // محاسب فوترة — commercial/billing side (matrix.ts: PM owns the cost side)
  'U-152': 'super_admin', // مدقّق داخلي — broadest read access of the eight; no dedicated auditor role in P0
  'U-160': 'site_manager', // مدخلة بيانات
  'U-171': 'external_client_rep', // ممثل العميل — the one external-realm account
}

function statusOf(user: User): 'active' | 'suspended' {
  return user.status === 'نشط' ? 'active' : 'suspended'
}

export async function seedUserAccounts(): Promise<void> {
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) {
    throw new Error(
      'SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it ' +
        '(CONVENTIONS §7: never commit a password, never hard-code one)',
    )
  }
  const passwordHash = await hash(password)
  const pool = appPool()

  for (const user of USERS) {
    const role = ROLE_BY_USER[user.id]
    if (!role) throw new Error(`seed-data USERS: no role mapping for ${user.id} (${user.name})`)
    const realm = ROLE_REALM[role]

    await pool.query(
      `INSERT INTO user_account
         (id, legal_entity_id, realm, login, display_name, status, password_hash, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6, 'seed')
       ON CONFLICT (id) DO NOTHING`,
      [seedId('user_account', user.id), realm, user.id, user.name, statusOf(user), passwordHash],
    )

    await pool.query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
       VALUES ($1, $2, $3, 'seed', '2026-01-01')
       ON CONFLICT (id) DO NOTHING`,
      [seedId('user_role', user.id), seedId('user_account', user.id), ROLE_ID(role)],
    )
  }
}
