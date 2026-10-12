import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import type { Page } from 'playwright-core'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Contract HR provisioning requires the guarded Tadamon stack.')
}
const login = 'qa-tadamon-contract-hr'
const email = `${login}@example.test`
const validFrom = '2026-07-01'
const existingRaw = readonlyQuery(`SELECT coalesce(json_build_object('id',id,'status',status)::text,'') FROM user_account WHERE login='${login}'`, { name: 'tadamon-contract-hr-login-before-invite', config }).result.trim()
const existing = existingRaw ? JSON.parse(existingRaw) as { id: string; status: string } : null
if (existing && existing.status !== 'invited') throw new HarnessError('DATABASE_GUARD', 'The dedicated synthetic contract HR account already exists outside the invited state; refusing to overwrite it.')
const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const apiObservations: Array<{ method: string; path: string; status: number }> = []
const matchObservations: Array<{ method: string; path: string; status: number; matched: boolean }> = []
let acceptPage: Page | undefined
function observeApi(page: Page) {
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.pathname.includes('/users/')) apiObservations.push({ method: response.request().method(), path: url.pathname, status: response.status() })
  })
  const originalWaitForResponse = page.waitForResponse.bind(page)
  page.waitForResponse = ((predicate: Parameters<typeof page.waitForResponse>[0], options?: Parameters<typeof page.waitForResponse>[1]) => originalWaitForResponse((response) => {
    const matched = typeof predicate === 'function' ? predicate(response) : false
    const url = new URL(response.url())
    if (url.pathname.includes('/users/')) matchObservations.push({ method: response.request().method(), path: url.pathname, status: response.status(), matched })
    return matched
  }, options)) as typeof page.waitForResponse
}
try {
  const adminContext = await createContext(browser, { config, userId: 'U-152' })
  contexts.push(adminContext)
  const admin = await loginAs(adminContext, 'U-152', config)
  observeApi(admin)
  const invited = existing
    ? await a13.resendInvitation(admin, { login, includeInvitationToken: true }, { config })
    : await a13.inviteUser(admin, {
      displayName: 'Tadamon July 2026 QA Contract HR',
      login,
      email,
      role: 'الموارد البشرية',
      includeInvitationToken: true,
    }, { config })
  if (invited.status < 200 || invited.status >= 300 || !invited.json.id || !invited.json.invitationToken) {
    throw new ProductError('API_NON_2XX', `A-13 synthetic HR invitation returned HTTP ${invited.status}.`, { status: invited.status })
  }
  const acceptContext = await createContext(browser, { config })
  contexts.push(acceptContext)
  acceptPage = await acceptContext.newPage()
  observeApi(acceptPage)
  const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
  const contractHrPassword = `${seedPassword}-TADAMON`
  if (contractHrPassword.length < 12) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic contract HR actor.')
  const accepted = await a13.acceptInvitation(acceptPage, {
    userId: String(invited.json.id),
    token: String(invited.json.invitationToken),
    password: contractHrPassword,
  }, { config })
  if (accepted.status < 200 || accepted.status >= 300) throw new ProductError('API_NON_2XX', `Synthetic HR invitation acceptance returned HTTP ${accepted.status}.`, { status: accepted.status })

  const scopeBefore = Number(readonlyQuery(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${login}' AND ds.scope_kind='legal_entity' AND ds.valid_from='${validFrom}' AND ds.withdrawn_at IS NULL`, { name: 'tadamon-contract-hr-legal-scope-before', config }).result.trim())
  if (!scopeBefore) {
    const result = await a13.grantScope(admin, {
      login,
      scopeKind: 'legal_entity',
      validFrom,
      reason: 'Tadamon July 2026 HR contract setup. Legal-entity scope is needed to select approved people before they have the site contracts that activate site/department scope.',
    }, { config })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-13 legal-entity scope returned HTTP ${result.status}.`, { status: result.status })
  }
  const scopeReadback = JSON.parse(readonlyQuery(`SELECT json_build_object('legal_entity',count(*) FILTER (WHERE ds.scope_kind='legal_entity'),'site',count(*) FILTER (WHERE ds.scope_kind='site'),'department',count(*) FILTER (WHERE ds.scope_kind='department'))::text FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${login}' AND ds.withdrawn_at IS NULL`, { name: 'tadamon-contract-hr-scope-readback', config }).result.trim()) as Record<string, number>
  if (scopeReadback.legal_entity !== 1 || scopeReadback.site !== 0 || scopeReadback.department !== 0) {
    throw new HarnessError('DATABASE_GUARD', `Synthetic HR scope is not limited to the legal entity before first contract: ${JSON.stringify(scopeReadback)}`)
  }
  let grantView = await a13.readUserGrants(admin, { login }, { config })
  let roleRows = (grantView as { roleGrants?: Array<Record<string, unknown>> }).roleGrants ?? []
  if (!roleRows.some((row) => JSON.stringify(row).includes('الموارد البشرية'))) {
    const roleGrant = await a13.grantRole(admin, {
      login,
      role: 'الموارد البشرية',
      validFrom,
      reason: 'Tadamon July 2026 E-3 contract creation as the owning HR role.',
    }, { config })
    if (roleGrant.status < 200 || roleGrant.status >= 300) throw new ProductError('API_NON_2XX', `A-13 HR role grant returned HTTP ${roleGrant.status}.`, { status: roleGrant.status })
    grantView = await a13.readUserGrants(admin, { login }, { config })
    roleRows = (grantView as { roleGrants?: Array<Record<string, unknown>> }).roleGrants ?? []
  }
  if (!roleRows.some((row) => JSON.stringify(row).includes('الموارد البشرية'))) throw new ProductError('UI_READBACK_MISMATCH', 'A-13 user grants do not show the HR owning role on the synthetic contract actor.', { payload: grantView })
  const hrRole = roleRows.some((row) => JSON.stringify(row).includes('الموارد البشرية'))
  const result = { login, role: 'الموارد البشرية', purpose: 'E-3 contract creation before site contracts exist', scopeReadback, invite: existing ? 'A-13 resend invitation accepted through the public UI' : 'A-13 invitation accepted through the public UI', apiObservations, grantView }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/contract-hr-actor.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS synthetic Tadamon HR actor ${JSON.stringify({ login, scopeReadback, hrRole, apiObservations })}\n`)
} catch (error) {
  const userState = readonlyQuery(`SELECT coalesce(json_build_object('status',status)::text,'') FROM user_account WHERE login='${login}'`, { name: 'tadamon-contract-hr-post-invite-state', config }).result.trim()
  const acceptanceUi = acceptPage ? await acceptPage.evaluate(() => ({
    path: window.location.pathname,
    title: document.title,
    alerts: Array.from(document.querySelectorAll('[role="alert"]')).map(node => (node.textContent ?? '').trim()),
    buttons: Array.from(document.querySelectorAll('button')).map(node => ({ text: (node.textContent ?? '').trim(), disabled: (node as HTMLButtonElement).disabled })).filter(button => button.text.includes('تفعيل')),
    inputs: Array.from(document.querySelectorAll('input')).map(node => ({ type: (node as HTMLInputElement).type, required: (node as HTMLInputElement).required, disabled: (node as HTMLInputElement).disabled, valueLength: (node as HTMLInputElement).value.length })),
  })).catch(() => null) : null
  process.stdout.write(`A13 diagnostic ${JSON.stringify({ apiObservations, matchObservations, acceptanceUi, userState: userState ? JSON.parse(userState) : null, error: error instanceof Error ? error.message : 'unknown' })}\n`)
  throw error
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
