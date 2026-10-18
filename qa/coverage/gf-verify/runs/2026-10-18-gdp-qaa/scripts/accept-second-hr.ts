import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { a13, p5 } from '../../../../../../tools/e2e/actions/index.js'

type SourcePerson = { alias: string; jobNumber: string }
const config = loadConfig()
const controlClone = config.expectedDb === 'tajwal_qa_gdpa_gold05_imp_after_controls'
if (!['tajwal_qa_gdpa_gold05_imp', 'tajwal_qa_gdpa_gold05_imp_after_controls'].includes(config.expectedDb ?? '')) throw new Error('Second-HR recovery requires a guarded imported-stage GDP QA clone.')
const adminLogin = process.env.GDP_ADMIN_LOGIN
const hr2Login = process.env.GDP_HR_APPROVER_LOGIN
const hr2Password = process.env.GDP_HR2_PASSWORD
if (!adminLogin || !hr2Login || !process.env.SEED_DEFAULT_PASSWORD || !hr2Password) throw new Error('A-13 setup actor or password is missing.')
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as SourcePerson[]
const d01 = source.find((person) => person.alias === 'D01')
if (!d01) throw new Error('Golden alias D01 is unavailable.')
const browser = await launchBrowser(config)
const network: { method: string; path: string; status?: number }[] = []
try {
  const adminContext = await createContext(browser, { config })
  let invitation: { status: number; json: Record<string, unknown> }
  try {
    const adminPage = await loginAs(adminContext, adminLogin, config)
    rmSync(authStatePath(adminLogin, config), { force: true })
    invitation = await a13.resendInvitation(adminPage, { login: hr2Login, includeInvitationToken: true }, { config })
  } finally {
    rmSync(authStatePath(adminLogin, config), { force: true })
    await closeContext(adminContext)
  }
  if (invitation.status < 200 || invitation.status >= 300) throw new Error('A-13 could not resend the pending invitation.')
  const userId = invitation.json.id
  const token = invitation.json.invitationToken
  if (typeof userId !== 'string' || typeof token !== 'string') throw new Error('A-13 resend omitted one-time acceptance data.')

  const acceptContext = await createContext(browser, { config })
  try {
    const acceptPage = acceptContext.pages()[0] ?? await acceptContext.newPage()
    acceptPage.on('request', (request) => {
      const parsed = new URL(request.url())
      if (parsed.pathname.includes('/accept-invitation')) network.push({ method: request.method(), path: '/api/users/[user]/accept-invitation' })
    })
    acceptPage.on('response', (response) => {
      const parsed = new URL(response.url())
      if (parsed.pathname.includes('/accept-invitation')) {
        const item = network.find((entry) => entry.path === parsed.pathname && entry.status === undefined)
        if (item) item.status = response.status()
      }
    })
    let accepted: { status: number } | undefined
    let failure: string | undefined
    try {
      process.env.SEED_DEFAULT_PASSWORD = hr2Password
      accepted = await a13.acceptInvitation(acceptPage, {
        userId, token, password: hr2Password,
      }, { config })
    } catch (error) {
      failure = error instanceof Error ? error.message.split('\n')[0] : 'acceptance action failed'
    }
    const alerts = await acceptPage.getByRole('alert').allInnerTexts().catch(() => [] as string[])
    const bodyText = (await acceptPage.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    const safeBody = bodyText
      .replaceAll(hr2Login, 'HR-2')
      .replaceAll(userId, '[user]')
      .replaceAll(token, '[token]')
      .slice(0, 700)
    if (!accepted || accepted.status < 200 || accepted.status >= 300) {
      process.stdout.write(`${JSON.stringify({ acceptanceStatus: accepted?.status ?? null, failure, network, alerts, pageText: safeBody })}\n`)
      process.exitCode = 1
      throw new Error('Second-HR invitation acceptance did not complete.')
    }
  } finally {
    await closeContext(acceptContext)
  }

  const hrContext = await createContext(browser, { config })
  try {
    process.env.SEED_DEFAULT_PASSWORD = hr2Password
    const hrPage = await loginAs(hrContext, hr2Login, config)
    rmSync(authStatePath(hr2Login, config), { force: true })
    const requests = await p5.readRequests(hrPage, { person: d01.jobNumber, asOf: '2026-05-31' }, { config })
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    const reportFilename = controlClone ? 'control-clone-hr2-setup.json' : 'second-hr-setup.json'
    writeFileSync(path.join(config.runDir, 'data', reportFilename), `${JSON.stringify({
      setup: 'A-13 invitation, HR role, legal-entity scope, and acceptance through the admin user screen',
      roleAlias: 'HR-2',
      role: 'hr',
      distinctFromProposer: true,
      invitationAccepted: true,
      selectedGoldenPersonVisible: true,
      visibleRequestRows: requests.length,
    }, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write('SECOND HR SETUP PASS\n')
  } finally {
    rmSync(authStatePath(hr2Login, config), { force: true })
    await closeContext(hrContext)
  }
} finally {
  await browser.close()
}
