import { hash } from 'argon2'
import type pg from 'pg'
import { appPool } from '../../../src/platform/db/pool.js'
import { ROLE_REALM, type RoleCode } from '../../../test/authz/matrix.js'
import { seedId } from '../ids.js'
import { ensureQaReasonCodeVocabularies } from './reason-codes.js'

export interface QaOrgScope {
  legalEntityId: string
  clientId: string
  siteId: string
  departmentId: string
  prefix?: string
  compositePersonas?: readonly ('hr_site_supervisor' | 'department_head' | 'attendance_manager')[]
  compositeEntityScope?: boolean
}

const QA_ACTOR = 'qa-seed'
const FROM = '2020-01-01'

async function withdrawOptionalHrSupervisor(tx: pg.PoolClient, login: string): Promise<void> {
  const id = seedId('qa_user_account', login)
  const { rows } = await tx.query<{ id: string; created_by: string }>(
    'SELECT id, created_by FROM user_account WHERE id = $1 OR login = $2', [id, login],
  )
  if (!rows.length) return
  if (rows.length !== 1 || rows[0]!.id !== id || rows[0]!.created_by !== QA_ACTOR) {
    throw new Error(`QA account collision for ${login}; refusing to modify another account`)
  }
  const reason = 'Optional QA composite persona omitted from seed manifest'
  await tx.query(
    `UPDATE user_account SET status='deactivated', deactivated_at=now(), deactivated_by=$2, deactivation_reason=$3
     WHERE id=$1 AND created_by=$2`, [id, QA_ACTOR, reason],
  )
  await tx.query(
    'UPDATE session SET revoked_at=now(), revoked_reason=$2 WHERE user_account_id=$1 AND revoked_at IS NULL', [id, reason],
  )
  await tx.query('UPDATE user_role SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL', [id])
  await tx.query('UPDATE data_scope SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL', [id])
}

async function withdrawOptionalDepartmentHead(tx: pg.PoolClient, login: string): Promise<void> {
  const id = seedId('qa_user_account', login)
  const { rows } = await tx.query<{ id: string; created_by: string }>(
    'SELECT id, created_by FROM user_account WHERE id = $1 OR login = $2', [id, login],
  )
  if (!rows.length) return
  if (rows.length !== 1 || rows[0]!.id !== id || rows[0]!.created_by !== QA_ACTOR) {
    throw new Error(`QA account collision for ${login}; refusing to modify another account`)
  }
  const reason = 'Optional QA composite persona omitted from seed manifest'
  await tx.query(
    `UPDATE user_account SET status='deactivated', deactivated_at=now(), deactivated_by=$2, deactivation_reason=$3
     WHERE id=$1 AND created_by=$2`, [id, QA_ACTOR, reason],
  )
  await tx.query(
    'UPDATE session SET revoked_at=now(), revoked_reason=$2 WHERE user_account_id=$1 AND revoked_at IS NULL', [id, reason],
  )
  await tx.query('UPDATE user_role SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL', [id])
  await tx.query('UPDATE data_scope SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL', [id])
}

async function withdrawOptionalAttendanceManager(tx: pg.PoolClient, login: string): Promise<void> {
  const id = seedId('qa_user_account', login)
  const { rows } = await tx.query<{ id: string; created_by: string }>(
    'SELECT id, created_by FROM user_account WHERE id = $1 OR login = $2', [id, login],
  )
  if (!rows.length) return
  if (rows.length !== 1 || rows[0]!.id !== id || rows[0]!.created_by !== QA_ACTOR) {
    throw new Error(`QA account collision for ${login}; refusing to modify another account`)
  }
  const reason = 'Optional QA attendance manager omitted from seed manifest'
  await tx.query(
    `UPDATE user_account SET status='deactivated', deactivated_at=now(), deactivated_by=$2, deactivation_reason=$3
     WHERE id=$1 AND created_by=$2`, [id, QA_ACTOR, reason],
  )
  await tx.query(
    'UPDATE session SET revoked_at=now(), revoked_reason=$2 WHERE user_account_id=$1 AND revoked_at IS NULL', [id, reason],
  )
  await tx.query('UPDATE user_role SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL', [id])
  await tx.query('UPDATE data_scope SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL', [id])
}

/** QA persona and reason-catalog layer. Call AFTER creating the coverage run's organization, never seedAll. */
export async function seedQaUsers(org: QaOrgScope): Promise<Record<string, string>> {
  const compositePersonas = new Set(org.compositePersonas ?? [])
  if (org.compositeEntityScope && !compositePersonas.has('hr_site_supervisor')) {
    throw new Error('compositeEntityScope requires the hr_site_supervisor composite persona')
  }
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

    // QA snapshot clones may predate later phase catalogs. Reuse the idempotent product
    // loaders so seeded screens have the same closed reason vocabularies as a full seed.
    await ensureQaReasonCodeVocabularies()

    // HR and payroll are central-office, entity-wide personas. P-2 scopes its runs
    // by legal entity, and T-2 reads do not enforce a department restriction beside
    // an entity grant. Never label either account department/site-only with a
    // broader entity grant that silently widens it.
    const personas: Array<{ key: string; role: RoleCode; additionalRoles?: RoleCode[]; scopeKind: string; scopeRef: string; includeLegalEntityScope: boolean }> = [
      { key: 'hr', role: 'hr', scopeKind: 'legal_entity', scopeRef: org.legalEntityId, includeLegalEntityScope: false },
      { key: 'payroll', role: 'payroll_accountant', scopeKind: 'legal_entity', scopeRef: org.legalEntityId, includeLegalEntityScope: false },
      { key: 'supervisor', role: 'site_supervisor', scopeKind: 'department', scopeRef: org.departmentId, includeLegalEntityScope: true },
      { key: 'client', role: 'external_client_rep', scopeKind: 'client', scopeRef: org.clientId, includeLegalEntityScope: false },
    ]
    if (compositePersonas.has('hr_site_supervisor')) {
      // This is an explicit, full-scope opt-in for the combined QA persona. The
      // legal-entity grant is not read-only: every authorization path that accepts
      // entity scope (including generic approval station checks) may use it.
      personas.push({ key: 'hr-supervisor', role: 'hr', additionalRoles: ['site_supervisor'], scopeKind: 'department', scopeRef: org.departmentId, includeLegalEntityScope: org.compositeEntityScope === true })
    }
    if (compositePersonas.has('department_head')) {
      personas.push({ key: 'department-head', role: 'department_head', scopeKind: 'department', scopeRef: org.departmentId, includeLegalEntityScope: false })
    }
    if (compositePersonas.has('attendance_manager')) {
      // T-1 hour reductions require attendance.adjustment.create, which the site-supervisor
      // role deliberately lacks. Keep this distinct, entity-scoped QA actor for audited
      // corrections; do not broaden the supervisor persona.
      personas.push({ key: 'attendance-manager', role: 'project_manager', scopeKind: 'legal_entity', scopeRef: org.legalEntityId, includeLegalEntityScope: false })
    }
    const accounts: Record<string, string> = {}
    for (const persona of personas) {
      const login = persona.key === 'hr-supervisor' ? `${prefix}-HR-SUPERVISOR` : `${prefix}-${persona.key.toUpperCase()}`
      const id = seedId('qa_user_account', login)
      const roles = [persona.role, ...(persona.additionalRoles ?? [])]
      const roleRows = await Promise.all(roles.map((roleCode) => tx.query<{ id: string }>(
        'SELECT id FROM role WHERE code = $1 AND realm = $2', [roleCode, ROLE_REALM[roleCode]],
      )))
      const missingRole = roleRows.findIndex((roleResult) => !roleResult.rows[0])
      if (missingRole >= 0) throw new Error(`QA requires the existing permission catalog role ${roles[missingRole]}; load p0 on the isolated database first`)
      const existing = await tx.query<{ id: string; created_by: string }>('SELECT id, created_by FROM user_account WHERE id = $1 OR login = $2', [id, login])
      if (existing.rows.some((row) => row.id !== id || row.created_by !== QA_ACTOR)) throw new Error(`QA account collision for ${login}; refusing to modify another account`)
      await tx.query(
        `INSERT INTO user_account (id,legal_entity_id,realm,login,display_name,status,password_hash,client_id,created_by)
         VALUES ($1,$2,$3,$4,$4,'active',$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET legal_entity_id=EXCLUDED.legal_entity_id, realm=EXCLUDED.realm,
           client_id=EXCLUDED.client_id, status='active', password_hash=EXCLUDED.password_hash,
           deactivated_at=NULL, deactivated_by=NULL, deactivation_reason=NULL`,
        [id, org.legalEntityId, ROLE_REALM[persona.role], login, passwordHash, persona.key === 'client' ? org.clientId : null, QA_ACTOR],
      )
      const roleGrantIds = roles.map((roleCode, index) => seedId('qa_user_role', index === 0 ? login : `${login}:${roleCode}`))
      await tx.query('UPDATE user_role SET withdrawn_at=now() WHERE user_account_id=$1 AND withdrawn_at IS NULL AND NOT(id=ANY($2::text[]))', [id, roleGrantIds])
      for (const [index, roleResult] of roleRows.entries()) {
        await tx.query(
          `INSERT INTO user_role (id,user_account_id,role_id,granted_by,valid_from)
           VALUES ($1,$2,$3,$4,$5::date) ON CONFLICT (id) DO UPDATE
             SET role_id=EXCLUDED.role_id, valid_to=NULL, withdrawn_at=NULL`,
          [roleGrantIds[index], id, roleResult.rows[0]!.id, QA_ACTOR, FROM],
        )
      }
      const scopes = [
        ...(persona.includeLegalEntityScope ? [{ kind: 'legal_entity', ref: org.legalEntityId }] : []),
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
      accounts[persona.key.replace('-', '_')] = id
    }
    if (!compositePersonas.has('hr_site_supervisor')) await withdrawOptionalHrSupervisor(tx, `${prefix}-HR-SUPERVISOR`)
    if (!compositePersonas.has('department_head')) await withdrawOptionalDepartmentHead(tx, `${prefix}-DEPARTMENT-HEAD`)
    if (!compositePersonas.has('attendance_manager')) await withdrawOptionalAttendanceManager(tx, `${prefix}-ATTENDANCE-MANAGER`)
    await tx.query('COMMIT')
    return accounts
  } catch (error) {
    await tx.query('ROLLBACK')
    throw error
  } finally {
    tx.release()
  }
}
