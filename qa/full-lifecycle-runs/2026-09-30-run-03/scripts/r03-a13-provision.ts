import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a13 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('A-13 provisioner refuses a non-R03 database.')
const credentialPath = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password'
const invitedPassword = readFileSync(credentialPath, 'utf8').trim()
if (invitedPassword.length < 12) throw new Error('Private QA invitation password must meet the UI minimum.')

const cohort = [
  { login: 'QA-R03-ONBOARD-REQ', name: 'QA Run03 Onboarding Requester', roles: ['site_manager'] },
  { login: 'QA-R03-ONBOARD-APP', name: 'QA Run03 Onboarding Approver', roles: ['hr'] },
  { login: 'QA-R03-OT-REQ', name: 'QA Run03 OT Requester', roles: ['department_head'] },
  { login: 'QA-R03-OT-AUTH', name: 'QA Run03 OT Authoriser', roles: ['project_manager'] },
  { login: 'QA-R03-PAYROLL-PROP', name: 'QA Run03 Payroll Proposer', roles: ['payroll_accountant'] },
  { login: 'QA-R03-PAYROLL-APP', name: 'QA Run03 Payroll Approver', roles: ['project_manager'] },
  { login: 'QA-R03-CLOSE-PROP', name: 'QA Run03 Close Proposer', roles: ['payroll_accountant'] },
  { login: 'QA-R03-CLOSE-APP', name: 'QA Run03 Close Approver', roles: ['project_manager'] },
  { login: 'QA-R03-PAYMENT-HOLD', name: 'QA Run03 Payment Holder', roles: ['payroll_accountant'] },
  { login: 'QA-R03-PAYMENT-RELEASE', name: 'QA Run03 Payment Releaser', roles: ['project_manager'] },
  { login: 'QA-R03-SOD', name: 'QA Run03 SoD Pair Probe', roles: ['payroll_accountant', 'project_manager'] },
] as const

function readUser(login: string): { id: string; status: string } | undefined {
  const raw = readonlyQuery(`SELECT json_build_object('id',id,'status',status) FROM user_account WHERE login='${login}'`, { name: 'a13-r03-user-state', config }).result.trim()
  return raw ? JSON.parse(raw) as { id: string; status: string } : undefined
}

function hasRole(login: string, role: string): boolean {
  return Number(readonlyQuery(
    `SELECT count(*) FROM user_role ur JOIN user_account ua ON ua.id=ur.user_account_id JOIN role r ON r.id=ur.role_id WHERE ua.login='${login}' AND r.code='${role}' AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to > CURRENT_DATE)`,
    { name: 'a13-r03-role-state', config },
  ).result.trim()) > 0
}

function hasEntityScope(login: string): boolean {
  return Number(readonlyQuery(
    `SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id WHERE ua.login='${login}' AND ds.scope_kind='legal_entity' AND ds.withdrawn_at IS NULL AND ds.valid_from <= CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to > CURRENT_DATE)`,
    { name: 'a13-r03-scope-state', config },
  ).result.trim()) > 0
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const roleCatalog = await a13.readRoleCatalog(page, { config })
  const provisioned: Array<{ login: string; status: string; roles: readonly string[]; legalEntityScope: boolean }> = []

  for (const user of cohort) {
    const existing = readUser(user.login)
    let status = existing?.status ?? 'new'
    let token: string | undefined
    let userId = existing?.id

    if (!existing) {
      const result = await a13.inviteUser(page, {
        displayName: user.name, login: user.login, email: `${user.login.toLowerCase()}@example.invalid`,
        includeInvitationToken: true,
      }, { config })
      const body = result.json as { id?: string; invitationToken?: string; status?: string }
      userId = body.id
      token = body.invitationToken
      status = String(body.status ?? 'invited')
    } else if (existing.status === 'invited') {
      const result = await a13.resendInvitation(page, { login: user.login, includeInvitationToken: true }, { config })
      const body = result.json as { id?: string; invitationToken?: string; status?: string }
      userId = body.id ?? existing.id
      token = body.invitationToken
      status = String(body.status ?? 'invited')
    }

    if (token && userId) {
      const accepted = await a13.acceptInvitation(page, { userId, token, password: invitedPassword }, { config })
      if (accepted.status < 200 || accepted.status >= 300) throw new Error(`Invitation acceptance failed for ${user.login}`)
      status = 'active'
    } else if (status !== 'active') {
      throw new Error(`A-13 user ${user.login} has unexpected state ${status}; no non-UI recovery attempted`)
    }

    for (const role of user.roles) {
      if (hasRole(user.login, role)) continue
      const granted = await a13.grantRole(page, {
        login: user.login, role, validFrom: '2026-01-01', validTo: '2027-01-01',
        reason: 'Run 03 owning-role setup for the July attendance lifecycle',
      }, { config, evidence: 'shot', evidenceKey: `B-a13-role-${user.login}` })
      if (granted.status < 200 || granted.status >= 300) throw new Error(`A-13 role grant failed for ${user.login}/${role}`)
    }

    if (!hasEntityScope(user.login)) {
      const scoped = await a13.grantScope(page, {
        login: user.login, scopeKind: 'legal_entity', validFrom: '2026-01-01', validTo: '2027-01-01',
        reason: 'Run 03 owning-role legal-entity scope for the July attendance lifecycle',
      }, { config, evidence: 'shot', evidenceKey: `B-a13-scope-${user.login}` })
      if (scoped.status < 200 || scoped.status >= 300) throw new Error(`A-13 legal-entity scope failed for ${user.login}`)
    }

    const missingRoles = user.roles.filter((role) => !hasRole(user.login, role))
    const scopeOk = hasEntityScope(user.login)
    const finalState = readUser(user.login)
    if (missingRoles.length || !scopeOk || finalState?.status !== 'active') {
      throw new Error(`A-13 read-back incomplete for ${user.login}: roles=${missingRoles.length}, scope=${scopeOk}, status=${finalState?.status}`)
    }
    provisioned.push({ login: user.login, status: finalState.status, roles: user.roles, legalEntityScope: true })
    process.stdout.write(`A13 READY ${user.login} roles=${user.roles.join(',')} scope=legal_entity\n`)
  }

  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/a13-role-users.json', `${JSON.stringify({ roleCatalogRows: roleCatalog.length, users: provisioned }, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(context)
  await browser.close()
}
