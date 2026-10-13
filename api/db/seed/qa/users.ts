import { hash } from 'argon2'
import { appPool } from '../../../src/platform/db/pool.js'
import { ROLE_REALM, type RoleCode } from '../../../test/authz/matrix.js'
import { seedId } from '../ids.js'

export interface QaOrgScope {
  legalEntityId: string
  clientId: string
  siteId: string
  departmentId: string
  prefix?: string
}

const QA_ACTOR = 'qa-seed'
const FROM = '2020-01-01'

/** Account-only QA layer. Call AFTER creating the coverage run's organization, never seedAll. */
export async function seedQaUsers(org: QaOrgScope): Promise<Record<string, string>> {
  const pool = appPool()
  const { rows: databases } = await pool.query<{ name: string }>('SELECT current_database() AS name')
  const database = databases[0]?.name ?? ''
  const expected = process.env.QA_EXPECTED_DB
  if (!/^tajwal_(qa|test)_[a-z0-9_]+$/.test(database) || database.startsWith('tajwal_test_tpl') || (expected && expected !== database)) {
    throw new Error('QA users require a dedicated tajwal_qa_* / tajwal_test_* database matching QA_EXPECTED_DB')
  }
  const prefix = org.prefix ?? 'QA'
  if (!/^QA(?:-[A-Z0-9]+)*$/.test(prefix)) throw new Error('QA account prefix must be QA or QA-<run-key>')
  const password = process.env.QA_SEED_PASSWORD
  if (!password) throw new Error('QA_SEED_PASSWORD is required; it is never stored in a manifest')
  const passwordHash = await hash(password)
  const tx = await pool.connect()
  try {
    await tx.query('BEGIN')
    const { rows: hierarchy } = await tx.query(
      `SELECT 1 FROM department d JOIN site s ON s.id = d.site_id JOIN client c ON c.id = s.client_id
        WHERE d.id = $1 AND s.id = $2 AND c.id = $3
          AND d.legal_entity_id = $4 AND s.legal_entity_id = $4 AND c.legal_entity_id = $4`,
      [org.departmentId, org.siteId, org.clientId, org.legalEntityId],
    )
    if (!hierarchy[0]) throw new Error('QA organization IDs must name one existing legal entity/client/site/department hierarchy')

    // HR and payroll are central-office, entity-wide personas. P-2 scopes its runs
    // by legal entity, and T-2 reads do not enforce a department restriction beside
    // an entity grant. Never label either account department/site-only with a
    // broader entity grant that silently widens it.
    const personas: Array<{ key: string; role: RoleCode; scopeKind: string; scopeRef: string; legalScope: boolean }> = [
      { key: 'hr', role: 'hr', scopeKind: 'legal_entity', scopeRef: org.legalEntityId, legalScope: false },
      { key: 'payroll', role: 'payroll_accountant', scopeKind: 'legal_entity', scopeRef: org.legalEntityId, legalScope: false },
      { key: 'supervisor', role: 'site_supervisor', scopeKind: 'department', scopeRef: org.departmentId, legalScope: true },
      { key: 'client', role: 'external_client_rep', scopeKind: 'client', scopeRef: org.clientId, legalScope: false },
    ]
    const accounts: Record<string, string> = {}
    for (const persona of personas) {
      const login = `${prefix}-${persona.key.toUpperCase()}`
      const id = seedId('qa_user_account', login)
      const role = await tx.query<{ id: string }>('SELECT id FROM role WHERE code = $1 AND realm = $2', [persona.role, ROLE_REALM[persona.role]])
      if (!role.rows[0]) throw new Error(`QA requires the existing permission catalog role ${persona.role}; load p0 on the isolated database first`)
      const existing = await tx.query<{ id: string; created_by: string }>('SELECT id, created_by FROM user_account WHERE id = $1 OR login = $2', [id, login])
      if (existing.rows.some((row) => row.id !== id || row.created_by !== QA_ACTOR)) throw new Error(`QA account collision for ${login}; refusing to modify another account`)
      await tx.query(
        `INSERT INTO user_account (id,legal_entity_id,realm,login,display_name,status,password_hash,client_id,created_by)
         VALUES ($1,$2,$3,$4,$4,'active',$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET legal_entity_id=EXCLUDED.legal_entity_id, realm=EXCLUDED.realm,
           client_id=EXCLUDED.client_id, status='active', password_hash=EXCLUDED.password_hash`,
        [id, org.legalEntityId, ROLE_REALM[persona.role], login, passwordHash, persona.key === 'client' ? org.clientId : null, QA_ACTOR],
      )
      const roleGrantId = seedId('qa_user_role', login)
      await tx.query('UPDATE user_role SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL AND id<>$2', [id, roleGrantId])
      await tx.query(
        `INSERT INTO user_role (id,user_account_id,role_id,granted_by,valid_from)
         VALUES ($1,$2,$3,$4,$5::date) ON CONFLICT (id) DO UPDATE
           SET role_id=EXCLUDED.role_id, valid_to=NULL, withdrawn_at=NULL`,
        [roleGrantId, id, role.rows[0].id, QA_ACTOR, FROM],
      )
      const scopes = [
        ...(persona.legalScope ? [{ kind: 'legal_entity', ref: org.legalEntityId }] : []),
        { kind: persona.scopeKind, ref: persona.scopeRef },
      ]
      const scopeIds = scopes.map((scope) => seedId('qa_data_scope', `${login}:${scope.kind}:${scope.ref}`))
      // Only these synthetic accounts are reconciled; withdraw grants rather than delete history.
      await tx.query('UPDATE data_scope SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL AND NOT(id=ANY($2::text[]))', [id, scopeIds])
      for (const [index, scope] of scopes.entries()) {
        await tx.query(
          `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
           VALUES ($1,$2,$3,$4,$5,$6::date) ON CONFLICT (id) DO UPDATE
             SET valid_to=NULL, withdrawn_at=NULL`,
          [scopeIds[index], id, scope.kind, scope.ref, QA_ACTOR, FROM],
        )
      }
      if (persona.key === 'client') {
        await tx.query(
          `INSERT INTO external_user_link (user_account_id,client_id,contact_email,sponsor_contact,
             verified_at,reverify_due_at,reverify_interval_days,invited_by,invited_at)
           VALUES ($1,$2,$3,'QA sponsor',now(),now()+interval '90 days',90,$4,now())
           ON CONFLICT (user_account_id) DO UPDATE SET client_id=EXCLUDED.client_id,
             verified_at=EXCLUDED.verified_at,reverify_due_at=EXCLUDED.reverify_due_at`,
          [id, org.clientId, `${login.toLowerCase()}@qa.example`, QA_ACTOR],
        )
      }
      accounts[persona.key] = id
    }
    await tx.query('COMMIT')
    return accounts
  } catch (error) {
    await tx.query('ROLLBACK')
    throw error
  } finally {
    tx.release()
  }
}
