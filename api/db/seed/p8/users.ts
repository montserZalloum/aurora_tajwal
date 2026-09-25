import { hash } from 'argon2'
import { appPool } from '../../../src/platform/db/pool.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'

const SEED_FROM = '2020-01-01'
const P8_ACCOUNTS = [
  { key: 'P8-INTERNAL-AUDITOR', login: 'p8.internal-auditor', displayName: 'مدقّق تقارير المرحلة الثامنة', role: 'internal_auditor' as const },
  { key: 'P8-SITE-PAYROLL', login: 'p8.site-payroll', displayName: 'محاسب رواتب موقع المرحلة الثامنة', role: 'payroll_accountant' as const, siteScoped: true },
] as const

export async function seedP8Users(): Promise<void> {
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) throw new Error('SEED_DEFAULT_PASSWORD is not set — phase 8 seed users need the configured seed password')
  const passwordHash = await hash(password)
  const pool = appPool()

  for (const account of P8_ACCOUNTS) {
    const accountId = seedId('user_account', account.key)
    await pool.query(
      `INSERT INTO user_account (id,legal_entity_id,realm,login,display_name,status,password_hash,created_by)
       VALUES ($1,default_legal_entity_id(),'staff',$2,$3,'active',$4,'seed')
       ON CONFLICT (id) DO NOTHING`,
      [accountId, account.login, account.displayName, passwordHash],
    )
    await pool.query(
      `INSERT INTO user_role (id,user_account_id,role_id,granted_by,valid_from)
       VALUES ($1,$2,$3,'seed',$4::date)
       ON CONFLICT (id) DO NOTHING`,
      [seedId('user_role', account.key), accountId, ROLE_ID(account.role), SEED_FROM],
    )
    await pool.query(
      `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
       SELECT $1,$2,'legal_entity',default_legal_entity_id(),'seed',$3::date
       ON CONFLICT (id) DO NOTHING`,
      [seedId('data_scope', `${account.key}:legal_entity`), accountId, SEED_FROM],
    )
    if ('siteScoped' in account) {
      const siteScopeId = seedId('data_scope', `${account.key}:site`)
      await pool.query(
        `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
         SELECT $1,$2,'site',s.id,'seed',$3::date
           FROM site s
          WHERE s.legal_entity_id = default_legal_entity_id()
          ORDER BY s.id
          LIMIT 1
         ON CONFLICT (id) DO NOTHING`,
        [siteScopeId, accountId, SEED_FROM],
      )
      const existing = await pool.query(
        `SELECT 1 FROM data_scope WHERE id = $1 AND user_account_id = $2 AND scope_kind = 'site'`,
        [siteScopeId, accountId],
      )
      if (!existing.rows[0]) throw new Error('phase 8 site-scoped payroll account requires a seeded site')
    }
  }
}
