import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { a13 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdv2_shut') throw new HarnessError('CONFIGURATION', 'Read-only actor setup requires the guarded qa2 DB.')
const login = 'QA-GDV2-READONLY'
const password = process.env.SEED_DEFAULT_PASSWORD
if (!password) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required but will not be logged.')
const exists = readonlyQuery(`SELECT count(*) FROM user_account WHERE login='${login}'`, { name: 'g94-readonly-actor-preflight', config }).result.trim()
if (exists !== '0') throw new HarnessError('DATABASE', `The dedicated read-only test actor already exists: ${exists}.`)
const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const publicContext = await createContext(browser, { config })
try {
  const admin = await loginAs(adminContext, 'U-152', config)
  const roles = await a13.readRoleCatalog(admin, { config })
  const readOnlyRole = roles.find(row => `${row.code ?? ''} ${row.name ?? ''}`.toLowerCase().includes('internal_auditor'))
    ?? roles.find(row => String(row.name ?? '').includes('مدقق'))
  if (!readOnlyRole?.name) throw new HarnessError('DATABASE', `A-13 role catalog lacks internal_auditor: ${JSON.stringify(roles)}`)
  const invited = await a13.inviteUser(admin, {
    displayName: 'QA GDV2 Read Only', login, email: 'qa-gdv2-readonly@example.invalid', includeInvitationToken: true,
  }, { config, evidence: 'shot', evidenceKey: 'g94-readonly-invitation' })
  const invitation = invited.json as { id?: string; invitationToken?: string }
  if (invited.status < 200 || invited.status >= 300 || !invitation.id || !invitation.invitationToken) {
    throw new HarnessError('AUTOMATION', `A-13 invitation omitted the in-memory acceptance token: ${invited.status}.`)
  }
  const publicPage = await publicContext.newPage()
  const accepted = await a13.acceptInvitation(publicPage, {
    userId: invitation.id,
    token: invitation.invitationToken,
    password: `${password}-GDV2-ReadOnly`,
  }, { config, evidence: 'shot', evidenceKey: 'g94-readonly-activation' })
  if (accepted.status < 200 || accepted.status >= 300) throw new HarnessError('AUTOMATION', `Read-only activation returned ${accepted.status}.`)
  await a13.grantRole(admin, { login, role: readOnlyRole.name, validFrom: '2026-10-17', reason: 'نطاق تدقيق للقراءة فقط' }, {
    config, evidence: 'shot', evidenceKey: 'g94-readonly-role',
  })
  await a13.grantScope(admin, { login, scopeKind: 'legal_entity', validFrom: '2026-10-17', reason: 'نطاق تدقيق للقراءة فقط' }, {
    config, evidence: 'shot', evidenceKey: 'g94-readonly-scope',
  })
  const grants = await a13.readUserGrants(admin, { login }, { config })
  const result = { database: config.expectedDb, login, role: 'internal_auditor', legalEntityScoped: true, passwordSaved: false, invitationTokenSaved: false, grants: grants.roleGrants.length + grants.scopeGrants.length, result: 'PASS' }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g94-readonly-actor.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS G-94 read-only actor role=${result.role} scope=legal_entity\n`)
} finally {
  await closeContext(publicContext)
  await closeContext(adminContext)
  await browser.close()
}
