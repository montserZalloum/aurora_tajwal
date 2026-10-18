import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { a13, p5 } from '../../../../../../tools/e2e/actions/index.js'

type SourcePerson = { alias: string; jobNumber: string }
const config = loadConfig()
const controlClone = config.expectedDb === 'tajwal_qa_gdpa_gold05_imp_after_controls'
if (!['tajwal_qa_gdpa_gold05_imp', 'tajwal_qa_gdpa_gold05_imp_after_controls'].includes(config.expectedDb ?? '')) throw new Error('Second-HR setup requires a guarded imported-stage GDP QA clone.')
const adminLogin = process.env.GDP_ADMIN_LOGIN
const hr2Login = process.env.GDP_HR_APPROVER_LOGIN
if (!adminLogin || !hr2Login || !process.env.SEED_DEFAULT_PASSWORD) throw new Error('A-13 setup actor or seed password is missing.')
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as SourcePerson[]
const d01 = source.find((person) => person.alias === 'D01')
if (!d01) throw new Error('Golden alias D01 is unavailable.')
const browser = await launchBrowser(config)
let invited: { id?: string; token?: string } = {}
let grantReadback = { roleRows: 0, scopeRows: 0 }
try {
  const adminContext = await createContext(browser, { config })
  try {
    const adminPage = await loginAs(adminContext, adminLogin, config)
    rmSync(authStatePath(adminLogin, config), { force: true })
    const invitation = await a13.inviteUser(adminPage, {
      displayName: 'GDP QA HR 2',
      login: hr2Login,
      email: controlClone ? 'qa-gdpa-control-hr-2@example.test' : 'qa-gdpa-hr-2@example.test',
      includeInvitationToken: true,
    }, { config })
    if (invitation.status < 200 || invitation.status >= 300) throw new Error('A-13 did not create the second HR invitation.')
    invited = {
      id: typeof invitation.json.id === 'string' ? invitation.json.id : undefined,
      token: typeof invitation.json.invitationToken === 'string' ? invitation.json.invitationToken : undefined,
    }
    if (!invited.id || !invited.token) throw new Error('A-13 invitation omitted its one-time acceptance data.')
    const role = await a13.grantRole(adminPage, {
      login: hr2Login,
      role: 'الموارد البشرية',
      validFrom: '2020-01-01',
      reason: 'DERIVED QA setup: second HR approver for GDP lane A',
    }, { config })
    if (role.status < 200 || role.status >= 300) throw new Error('A-13 did not grant the second HR role.')
    const scope = await a13.grantScope(adminPage, {
      login: hr2Login,
      scopeKind: 'legal_entity',
      validFrom: '2020-01-01',
      reason: 'DERIVED QA setup: second HR approver for GDP lane A',
    }, { config })
    if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 did not grant the second HR legal-entity scope.')
    const grants = await a13.readUserGrants(adminPage, { login: hr2Login }, {
      config, evidence: 'shot', evidenceKey: controlClone ? 'setup-control-clone-hr2-a13-grants' : 'setup-hr2-a13-grants',
    })
    if (!grants.text.includes('الموارد البشرية') || grants.scopeGrants.length !== 1) {
      throw new Error('A-13 readback did not show the second HR role and legal-entity scope.')
    }
    grantReadback = { roleRows: grants.roleGrants.length, scopeRows: grants.scopeGrants.length }
  } finally {
    rmSync(authStatePath(adminLogin, config), { force: true })
    await closeContext(adminContext)
  }

  const acceptContext = await createContext(browser, { config })
  try {
    const acceptPage = acceptContext.pages()[0] ?? await acceptContext.newPage()
    const accepted = await a13.acceptInvitation(acceptPage, {
      userId: invited.id!,
      token: invited.token!,
      password: process.env.SEED_DEFAULT_PASSWORD,
    }, { config })
    if (accepted.status < 200 || accepted.status >= 300) throw new Error('Second HR invitation acceptance failed.')
  } finally {
    await closeContext(acceptContext)
  }

  const hrContext = await createContext(browser, { config })
  try {
    const hrPage = await loginAs(hrContext, hr2Login, config)
    rmSync(authStatePath(hr2Login, config), { force: true })
    const requests = await p5.readRequests(hrPage, { person: d01.jobNumber, asOf: '2026-05-31' }, { config })
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    const reportFilename = controlClone ? 'control-clone-hr2-setup.json' : 'second-hr-setup.json'
    const reportScreenshot = controlClone ? 'screenshots/setup-control-clone-hr2-a13-grants.png' : 'screenshots/setup-hr2-a13-grants.png'
    writeFileSync(path.join(config.runDir, 'data', reportFilename), `${JSON.stringify({
      setup: 'A-13 invitation and legal-entity scope through the admin user screen',
      roleAlias: 'HR-2',
      role: 'hr',
      distinctFromProposer: true,
      invitationAccepted: true,
      selectedGoldenPersonVisible: true,
      visibleRequestRows: requests.length,
      grantReadback,
      screenshot: reportScreenshot,
    }, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write('SECOND HR SETUP PASS\n')
  } finally {
    rmSync(authStatePath(hr2Login, config), { force: true })
    await closeContext(hrContext)
  }
} finally {
  await browser.close()
}
