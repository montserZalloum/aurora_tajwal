import { hash } from 'argon2'
import { appPool } from '../../../src/platform/db/pool.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { siteId } from '../p1/keys.js'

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
    if ('siteScoped' in account) {
      const targetSiteId = siteId('TAD')
      const siteScopeId = seedId('data_scope', `${account.key}:site:${targetSiteId}`)
      const targetSite = await pool.query(
        'SELECT 1 FROM site WHERE id = $1 AND legal_entity_id = default_legal_entity_id()',
        [targetSiteId],
      )
      if (!targetSite.rows[0]) throw new Error('phase 8 site-scoped payroll account requires seeded August-payroll site TAD')

      // Replace only seed-owned legacy scopes; withdrawn grants remain in the audit trail.
      await pool.query(
        `UPDATE data_scope SET withdrawn_at = COALESCE(withdrawn_at, now())
          WHERE user_account_id = $1 AND granted_by = 'seed' AND withdrawn_at IS NULL
            AND (scope_kind = 'legal_entity' OR (scope_kind = 'site' AND id <> $2))`,
        [accountId, siteScopeId],
      )
      await pool.query(
        `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
         VALUES ($1,$2,'site',$3,'seed',$4::date)
         ON CONFLICT (id) DO UPDATE
           SET user_account_id = EXCLUDED.user_account_id,
               scope_ref = EXCLUDED.scope_ref,
               granted_by = EXCLUDED.granted_by,
               valid_from = EXCLUDED.valid_from,
               valid_to = NULL,
               withdrawn_at = NULL`,
        [siteScopeId, accountId, targetSiteId, SEED_FROM],
      )
      const existing = await pool.query(
        `SELECT 1 FROM data_scope WHERE id = $1 AND user_account_id = $2 AND scope_kind = 'site'
          AND scope_ref = $3 AND withdrawn_at IS NULL`,
        [siteScopeId, accountId, targetSiteId],
      )
      if (!existing.rows[0]) throw new Error('phase 8 site-scoped payroll account requires active site scope TAD')
    } else {
      await pool.query(
        `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
         SELECT $1,$2,'legal_entity',default_legal_entity_id(),'seed',$3::date
         ON CONFLICT (id) DO NOTHING`,
        [seedId('data_scope', `${account.key}:legal_entity`), accountId, SEED_FROM],
      )
    }
  }
}
