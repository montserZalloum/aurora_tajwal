import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { a13, p2, p5 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (!['tajwal_qa_gdpa_gold05_imp', 'tajwal_qa_gdpa_gold05_imp_after_controls'].includes(config.expectedDb ?? '')) throw new Error('Lane actor setup requires a guarded imported-stage GDP QA clone.')
const adminLogin = process.env.GDP_ADMIN_LOGIN
const rolePassword = process.env.GDP_LANE_ROLE_PASSWORD
if (!adminLogin || !process.env.SEED_DEFAULT_PASSWORD || !rolePassword || rolePassword.length < 12) {
  throw new Error('A-13 admin, seed password, and private 12-character lane actor password are required.')
}
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as Array<{ alias: string; jobNumber: string }>
const d01 = source.find(person => person.alias === 'D01')
if (!d01) throw new Error('Golden alias D01 is unavailable.')
const actors = [
  { login: 'QA-GDPA-HR1', name: 'GDP QA HR proposer', email: 'qa-gdpa-hr1@example.test', role: 'الموارد البشرية', key: 'hr1' },
  { login: 'QA-GDPA-PAYROLL', name: 'GDP QA payroll', email: 'qa-gdpa-payroll@example.test', role: 'محاسب رواتب', key: 'payroll' },
] as const
const browser = await launchBrowser(config)
const inviteData: Array<{ login: string; userId: string; token: string; role: string }> = []
try {
  const adminContext = await createContext(browser, { config, userId: adminLogin })
  try {
    const adminPage = await loginAs(adminContext, adminLogin, config)
    rmSync(authStatePath(adminLogin, config), { force: true })
    for (const actor of actors) {
      const invitation = await a13.inviteUser(adminPage, {
        displayName: actor.name,
        login: actor.login,
        email: actor.email,
        includeInvitationToken: true,
      }, { config })
      if (invitation.status < 200 || invitation.status >= 300) throw new Error(`A-13 invitation failed for ${actor.key}.`)
      const userId = invitation.json.id
      const token = invitation.json.invitationToken
      if (typeof userId !== 'string' || typeof token !== 'string') throw new Error(`A-13 invitation omitted acceptance data for ${actor.key}.`)
      const role = await a13.grantRole(adminPage, {
        login: actor.login,
        role: actor.role,
        validFrom: '2020-01-01',
        reason: 'DERIVED QA setup: owner-role account for GDP lane A',
      }, { config })
      if (role.status < 200 || role.status >= 300) throw new Error(`A-13 role grant failed for ${actor.key}.`)
      const scope = await a13.grantScope(adminPage, {
        login: actor.login,
        scopeKind: 'legal_entity',
        validFrom: '2020-01-01',
        reason: 'DERIVED QA setup: owner-role account for GDP lane A',
      }, { config })
      if (scope.status < 200 || scope.status >= 300) throw new Error(`A-13 scope grant failed for ${actor.key}.`)
      const grants = await a13.readUserGrants(adminPage, { login: actor.login }, {
        config, evidence: 'shot', evidenceKey: `setup-${actor.key}-a13-grants`,
      })
      if (!grants.text.includes(actor.role) || grants.scopeGrants.length !== 1) throw new Error(`A-13 grant readback failed for ${actor.key}.`)
      inviteData.push({ login: actor.login, userId, token, role: actor.role })
    }
  } finally {
    rmSync(authStatePath(adminLogin, config), { force: true })
    await closeContext(adminContext)
  }

  for (const actor of inviteData) {
    const acceptContext = await createContext(browser, { config })
    try {
      const acceptPage = acceptContext.pages()[0] ?? await acceptContext.newPage()
      process.env.SEED_DEFAULT_PASSWORD = rolePassword
      const accepted = await a13.acceptInvitation(acceptPage, { userId: actor.userId, token: actor.token, password: rolePassword }, { config })
      if (accepted.status < 200 || accepted.status >= 300) throw new Error(`A-13 acceptance failed for ${actor.role}.`)
    } finally {
      await closeContext(acceptContext)
    }
  }

  const visibility: Record<string, unknown> = {}
  for (const actor of actors) {
    const context = await createContext(browser, { config, userId: actor.login })
    try {
      process.env.SEED_DEFAULT_PASSWORD = rolePassword
      const page = await loginAs(context, actor.login, config)
      rmSync(authStatePath(actor.login, config), { force: true })
      if (actor.key === 'hr1') {
        const rows = await p5.readRequests(page, { person: d01.jobNumber, asOf: '2026-05-31' }, { config })
        visibility.hr1P5RequestRows = rows.length
      } else {
        const runs = await p2.readRuns(page, {}, { config })
        visibility.payrollP2Runs = runs.length
      }
    } finally {
      rmSync(authStatePath(actor.login, config), { force: true })
      await closeContext(context)
    }
  }
  const report = {
    setup: 'DERIVED A-13 invitations, role grants, legal-entity scopes, accepted invitations, and owning-screen visibility checks',
    actors: actors.map(actor => ({ alias: actor.key === 'hr1' ? 'HR-1' : 'PAYROLL-1', role: actor.role, distinctFromSeededAlias: true })),
    hr2: 'HR-2 retained from separate A-13 setup',
    passwords: 'one-time private values; not stored in run evidence',
    visibility,
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', 'lane-actors-setup.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write('LANE ACTORS SETUP PASS\n')
} finally {
  await browser.close()
}
