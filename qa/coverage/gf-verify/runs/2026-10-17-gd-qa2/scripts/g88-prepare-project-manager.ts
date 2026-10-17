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
if (config.expectedDb !== 'tajwal_qa_gdv2_shut_g88_r3' || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 payroll actor setup requires the qa2 computed Shutdown clone and assigned ports.')
}
const login = 'QA-GFVC-G88-PM'
const password = process.env.SEED_DEFAULT_PASSWORD
if (!password) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required for the invitation acceptance step; it is not saved.')
const projectManagerPassword = `${password}-G88-Cycle`

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const admin = await loginAs(context, 'U-152', config)
  const roles = await a13.readRoleCatalog(admin, { config, evidence: 'none' })
  const projectManager = roles.find((row) => row.code === 'project_manager')
  if (!projectManager?.name) {
    throw new HarnessError('DATABASE', 'A-13 role catalog did not contain the project_manager role.')
  }
  const existingStatus = readonlyQuery(`SELECT status FROM user_account WHERE login='${login}'`, {
    name: 'g88-project-manager-invitation-preflight', config,
  }).result.trim()
  // Resend is used only for a pending invitation from a retry; otherwise create
  // the dedicated actor without a role, activate it, then grant the owning role.
  const invitation = existingStatus === ''
    ? await a13.inviteUser(admin, {
      displayName: 'QA GFVC G88 Project Manager',
      login,
      email: 'qa-gfvc-g88-pm@example.invalid',
      includeInvitationToken: true,
    }, { config, evidence: 'shot', evidenceKey: 'g88-project-manager-invitation' })
    : existingStatus === 'invited'
      ? await a13.resendInvitation(admin, { login, includeInvitationToken: true }, {
        config, evidence: 'shot', evidenceKey: 'g88-project-manager-invitation',
      })
      : (() => { throw new HarnessError('DATABASE', `The dedicated project manager already has unexpected status ${existingStatus}.`) })()
  const userId = String(invitation.json.id ?? '')
  const token = String(invitation.json.invitationToken ?? '')
  if (invitation.status < 200 || invitation.status >= 300 || !userId || !token) {
    throw new HarnessError('AUTOMATION', `A-13 invitation did not return an in-memory acceptance token for ${login}.`)
  }

  const publicContext = await createContext(browser, { config })
  try {
    const publicPage = await publicContext.newPage()
    const acceptResponses: Array<{ status: number; url: string }> = []
    publicPage.on('response', (response) => {
      if (response.request().method() === 'POST') acceptResponses.push({ status: response.status(), url: response.url() })
    })
    try {
      await a13.acceptInvitation(publicPage, { userId, token, password: projectManagerPassword }, {
      config, evidence: 'shot', evidenceKey: 'g88-project-manager-activate',
      })
    } catch (cause) {
      mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
      writeFileSync(path.join(config.runDir, 'data/g88-project-manager-accept-diagnostic.json'), `${JSON.stringify({
        responses: acceptResponses,
        pageText: (await publicPage.locator('body').innerText().catch(() => '')).slice(0, 600),
        error: cause instanceof Error ? cause.message : String(cause),
      }, null, 2)}\n`, { mode: 0o600 })
      throw cause
    }
  } finally {
    await closeContext(publicContext)
  }
  await a13.grantRole(admin, {
    login,
    role: projectManager.name,
    validFrom: '2026-10-16',
    reason: 'دور QA لدورة السلف',
  }, { config, evidence: 'shot', evidenceKey: 'g88-project-manager-role' })
  await a13.grantScope(admin, {
    login,
    scopeKind: 'legal_entity',
    validFrom: '2026-10-16',
    reason: 'نطاق QA لدورة السلف',
  }, { config, evidence: 'shot', evidenceKey: 'g88-project-manager-entity-scope' })

  const grants = await a13.readUserGrants(admin, { login }, { config, evidence: 'none' })
  const text = grants.text.toLowerCase()
  if (!text.includes('project_manager') && !text.includes(projectManager.name)) {
    throw new HarnessError('DATABASE', `A-13 readback did not confirm the project manager role for ${login}.`)
  }
  const output = {
    database: config.expectedDb,
    login,
    role: 'project_manager',
    scope: 'current QA legal entity',
    status: 'active',
    passwordSaved: false,
    invitationTokenSaved: false,
    result: 'PASS',
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g88-project-manager-account.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS G-88 prepared scoped owning-role account ${JSON.stringify({ login, role: output.role, scope: output.scope })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
