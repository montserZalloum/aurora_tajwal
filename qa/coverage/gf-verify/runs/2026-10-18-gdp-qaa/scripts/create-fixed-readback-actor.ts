import { rmSync } from 'node:fs'
import { a13 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('Fixed-build readback actor setup requires the guarded qaa database.')
const adminLogin = process.env.GDP_ADMIN_LOGIN
const actorLogin = 'QA-GDPA-FIXED-READBACK-HR'
const password = process.env.GDP_FIXED_READBACK_PASSWORD
if (!adminLogin || !password) throw new Error('Configured admin and seed credentials are required for the readback actor setup.')

const browser = await launchBrowser(config)
let userId: string | undefined
let token: string | undefined
try {
  const context = await createContext(browser, { config })
  try {
    const page = await loginAs(context, adminLogin, config)
    rmSync(authStatePath(adminLogin, config), { force: true })
    const invitation = await a13.resendInvitation(page, { login: actorLogin, includeInvitationToken: true }, { config })
    if (invitation.status < 200 || invitation.status >= 300) throw new Error('A-13 did not resend the fixed-build readback actor invitation.')
    userId = typeof invitation.json.id === 'string' ? invitation.json.id : undefined
    token = typeof invitation.json.invitationToken === 'string' ? invitation.json.invitationToken : undefined
    if (!userId || !token) throw new Error('A-13 invitation omitted acceptance data.')
  } finally {
    rmSync(authStatePath(adminLogin, config), { force: true })
    await closeContext(context)
  }
  const acceptContext = await createContext(browser, { config })
  try {
    const page = acceptContext.pages()[0] ?? await acceptContext.newPage()
    let accepted: Awaited<ReturnType<typeof a13.acceptInvitation>>
    try {
      accepted = await a13.acceptInvitation(page, { userId: userId!, token: token!, password }, { config })
    } catch (error) {
      const alerts = await page.getByRole('alert').allInnerTexts().catch(() => [] as string[])
      const body = (await page.locator('body').innerText().catch(() => '')).replaceAll(actorLogin, 'HR-READBACK').replaceAll(userId!, '[user]').replaceAll(token!, '[token]').slice(0, 500)
      process.stdout.write(JSON.stringify({ acceptanceError: error instanceof Error ? error.message.split('\n')[0] : 'failed', alerts, body }) + '\n')
      throw error
    }
    if (accepted.status < 200 || accepted.status >= 300) throw new Error('Readback HR invitation acceptance failed.')
  } finally {
    await closeContext(acceptContext)
  }
  process.stdout.write(JSON.stringify({ setup: 'A-13 invitation, HR role, legal-entity scope, and acceptance', actor: 'HR-READBACK', distinct: true }) + '\n')
} finally {
  await browser.close()
}
