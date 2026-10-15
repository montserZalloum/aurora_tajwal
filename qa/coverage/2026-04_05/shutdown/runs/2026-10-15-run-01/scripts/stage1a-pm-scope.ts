import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const login = 'QA-SHUT0405-PM'
const displayName = 'QA Shutdown Project Manager'
const email = 'qa-shut0405-pm@example.test'
const adminLogin = 'U-152'
const validFrom = '2026-04-13'
const reason = 'SHUT0405 April–May 2026 coverage: entity-scoped project manager for OT authorisation (G-75).'

if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 project-manager setup requires the guarded 3650/4823 stack.')
}
const seedPassword = process.env.SEED_DEFAULT_PASSWORD
if (!seedPassword) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required; its value is never logged.')
// Invitation acceptance requires at least 12 characters; keep this QA-only credential in memory.
const invitationPassword = `${seedPassword}SHUT0405!2026`

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-1a-pm-${name}`, config }).result.trim()
const existingRaw = query(`SELECT json_build_object('id',id,'status',status)::text FROM user_account WHERE login=${quote(login)}`, 'existing-account')
const existing = existingRaw ? JSON.parse(existingRaw) as { id: string; status: string } : null
if (existing && !['invited', 'active'].includes(existing.status)) {
  throw new HarnessError('CONFIGURATION', `Refusing to modify ${login} with unexpected account status ${existing.status}.`)
}
const legalEntityId = query(`SELECT id FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'`, 'default-entity')
if (!legalEntityId) throw new HarnessError('DATABASE', 'The active default TAJWAL legal entity was not found.')

const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: adminLogin })
try {
  const admin = await loginAs(adminContext, adminLogin, config)
  let invited: { id?: string; login?: string; status?: string; invitationToken?: unknown } | undefined
  if (!existing) {
    const response = await a13.inviteUser(admin, {
      displayName, login, email, includeInvitationToken: true,
    }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-pm-invite-a13' })
    if (response.status < 200 || response.status >= 300) {
      throw new ProductError('API_NON_2XX', `A-13 SHUT0405 PM invitation returned HTTP ${response.status}.`, { status: response.status, payload: response.json })
    }
    invited = response.json as typeof invited
  } else if (existing.status === 'invited') {
    const response = await a13.resendInvitation(admin, { login, includeInvitationToken: true }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-pm-resend-a13' })
    if (response.status < 200 || response.status >= 300) {
      throw new ProductError('API_NON_2XX', `A-13 SHUT0405 PM invitation resend returned HTTP ${response.status}.`, { status: response.status, payload: response.json })
    }
    invited = response.json as typeof invited
  }

  if (invited) {
    if (!invited.id || invited.login !== login || typeof invited.invitationToken !== 'string' || !invited.invitationToken) {
      throw new HarnessError('CONFIGURATION', 'A-13 invitation response omitted the expected login, user id, or invitation token needed for local QA acceptance.')
    }
    const accepted = await a13.acceptInvitation(admin, {
      userId: invited.id,
      token: invited.invitationToken,
      password: invitationPassword,
    }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-pm-accept-invitation' })
    if (accepted.status < 200 || accepted.status >= 300) {
      throw new ProductError('API_NON_2XX', `SHUT0405 PM invitation acceptance returned HTTP ${accepted.status}.`, { status: accepted.status, payload: accepted.json })
    }
  }

  const roleCount = Number(query(`
    SELECT count(*) FROM user_role ur JOIN user_account u ON u.id=ur.user_account_id JOIN role r ON r.id=ur.role_id
     WHERE u.login=${quote(login)} AND r.code='project_manager' AND ur.withdrawn_at IS NULL
       AND ur.valid_from<=CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)
  `, 'active-project-manager-role-count'))
  if (roleCount > 1) throw new HarnessError('DATABASE', `More than one active project_manager grant exists for ${login}.`)
  if (roleCount === 0) {
    const role = await a13.grantRole(admin, { login, role: 'project_manager', validFrom, reason }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-pm-role-a13' })
    if (role.status < 200 || role.status >= 300) {
      throw new ProductError('API_NON_2XX', `A-13 SHUT0405 PM role grant returned HTTP ${role.status}.`, { status: role.status, payload: role.json })
    }
  }

  const scopeCount = Number(query(`
    SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
     WHERE u.login=${quote(login)} AND ds.scope_kind='legal_entity' AND ds.scope_ref=${quote(legalEntityId)}
       AND ds.withdrawn_at IS NULL AND ds.valid_from<=CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)
  `, 'active-entity-scope-count'))
  if (scopeCount > 1) throw new HarnessError('DATABASE', `More than one active matching legal-entity scope exists for ${login}.`)
  if (scopeCount === 0) {
    const scope = await a13.grantScope(admin, { login, scopeKind: 'legal_entity', validFrom, reason }, { config, evidence: 'shot', evidenceKey: 'stage1a-shut0405-pm-entity-scope-a13' })
    if (scope.status < 200 || scope.status >= 300) {
      throw new ProductError('API_NON_2XX', `A-13 SHUT0405 PM entity-scope grant returned HTTP ${scope.status}.`, { status: scope.status, payload: scope.json })
    }
  }

  const originalPassword = process.env.SEED_DEFAULT_PASSWORD
  process.env.SEED_DEFAULT_PASSWORD = invitationPassword
  try {
    const pmContext = await createContext(browser, { config, userId: login })
    try {
      const pm = await loginAs(pmContext, login, config)
      const identity = await pm.evaluate(async () => {
        const response = await fetch('/api/auth/me')
        return { status: response.status, body: await response.json() as { roles?: string[]; scopes?: Array<{ kind: string; ref: string }> } }
      })
      if (identity.status !== 200 || !identity.body.roles?.includes('project_manager')
        || !identity.body.scopes?.some(scope => scope.kind === 'legal_entity' && scope.ref === legalEntityId)) {
        throw new HarnessError('DATABASE', `QA project-manager authenticated identity did not resolve its role/entity scope: ${JSON.stringify(identity)}.`)
      }
    } finally {
      await closeContext(pmContext)
    }
  } finally {
    process.env.SEED_DEFAULT_PASSWORD = originalPassword
  }

  const raw = query(`
    SELECT json_build_object(
      'id',u.id,'login',u.login,'displayName',u.display_name,'status',u.status,'legalEntityId',u.legal_entity_id,
      'roles',COALESCE((SELECT json_agg(r.code ORDER BY r.code) FROM user_role ur JOIN role r ON r.id=ur.role_id
        WHERE ur.user_account_id=u.id AND ur.withdrawn_at IS NULL AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)),'[]'::json),
      'scopes',COALESCE((SELECT json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text)
        ORDER BY ds.scope_kind,ds.scope_ref) FROM data_scope ds WHERE ds.user_account_id=u.id AND ds.withdrawn_at IS NULL
          AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)),'[]'::json)
    )::text FROM user_account u WHERE u.login=${quote(login)}
  `, 'persisted-role-and-scope')
  if (!raw) throw new HarnessError('DATABASE', 'A-13 project-manager user was not persisted.')
  const account = JSON.parse(raw) as {
    id: string; login: string; status: string; legalEntityId: string; roles: string[]
    scopes: Array<{ kind: string; ref: string; validFrom: string }>
  }
  if (account.login !== login || account.status !== 'active' || account.legalEntityId !== legalEntityId
    || !account.roles.includes('project_manager') || account.scopes.length !== 1
    || account.scopes[0]?.kind !== 'legal_entity' || account.scopes[0]?.ref !== legalEntityId
    || account.scopes[0]?.validFrom !== validFrom) {
    throw new HarnessError('DATABASE', `SHUT0405 PM role/scope differs from the ruling: ${JSON.stringify(account)}.`)
  }

  const output = {
    database,
    account,
    actor: `${adminLogin} via A-13 invitation, role grant, and entity-scope grant; invitation acceptance uses the public A-13 flow`,
    authorizationPurpose: 'A-17 overtime authorization only in the planned SHUT0405 coverage sequence',
    reason,
    passwordHandling: 'invitation password was held in memory; the accepted session was saved in the run-local auth state for future scoped actions',
  }
  const target = path.join(config.runDir, 'data/stage1a-pm-scope.json')
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS SHUT0405 entity-scoped PM ${JSON.stringify({ database, login, userId: account.id, role: 'project_manager', scopeKind: 'legal_entity', validFrom })}\n`)
} finally {
  await closeContext(adminContext)
  await browser.close()
}
