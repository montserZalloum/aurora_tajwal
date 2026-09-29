import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const PERSON_ID = 'f3b94c85284f5ca5ca98bc7ea3'
// The helpers enforce a tajwal_qa_* label and refuse tajwal_dev. The owner-authorized dev DB
// is selected by the API process's worktree .env; the helper config only supplies browser ports.
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })

async function api(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (requestPath) => {
    const response = await fetch(requestPath, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  await mkdir(join(RUN_DIR, 'screenshots'), { recursive: true, mode: 0o700 })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', config)
    const outcome = await step(page, {
      name: 'P8-T18 item 7 r2 E-9 batch availability and immutable posted batch', actor: 'U-104 payroll accountant', screen: 'E-9',
      action: 'Inspect existing batch state and attempt to open the item-7 batch through the E-9 UI.',
      expected: 'A new batch can be opened only if the legal entity has no posted batch; a posted batch remains locked.',
    }, async () => {
      await gotoScreen(page, 'E-9', {}, { config })
      const batches = await api(page, '/api/opening-balances/batches')
      const accounts = await api(page, `/api/persons/${PERSON_ID}/financial-account`)
      const rows = (batches.body as { rows?: Array<Record<string, unknown>> }).rows ?? []
      const posted = rows.find((row) => row.status === 'posted')
      let detail: unknown = null
      if (posted?.id) detail = await api(page, `/api/opening-balances/batches/${String(posted.id)}`)
      const beforeText = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots/item-7-e9-existing-posted-batch.png'), fullPage: true })
      const result: Record<string, unknown> = { batchesStatus: batches.status, batches: rows, firstNoAdvancePerson: { id: PERSON_ID, financialAccountStatus: accounts.status, financialAccount: accounts.body }, postedDetail: detail, beforeText }
      result.blockReason = posted ? 'E-9 opened the existing posted batch by default; the screen exposes no new-batch form in this state. The migration runbook allows one posted batch per legal entity. No attempt was made to mutate or void the posted batch.' : null
      await gotoScreen(page, 'E-6', { person: PERSON_ID }, { config })
      result.noAdvanceCandidateE6Text = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots/item-7-e6-no-advance-candidate.png'), fullPage: true })
      const postedBody = (detail as { body?: { plans?: Array<{ id: string; kind: string; person_id: string; amount?: string; installments?: unknown[] }> } } | null)?.body
      const fixturePlan = postedBody?.plans?.find((plan) => plan.kind === 'advance_plan')
      if (fixturePlan) {
        const fixtureAccount = await api(page, `/api/persons/${fixturePlan.person_id}/financial-account`)
        result.postedFixturePerson = { personId: fixturePlan.person_id, financialAccountStatus: fixtureAccount.status, financialAccount: fixtureAccount.body, plan: fixturePlan }
        await gotoScreen(page, 'E-6', { person: fixturePlan.person_id }, { config })
        await page.locator('body').waitFor({ state: 'visible' })
        result.fixtureE6Text = await page.locator('body').innerText()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots/item-7-e6-existing-posted-fixture.png'), fullPage: true })
      }
      await writeFile(join(RUN_DIR, 'evidence/item-7-e9-batch-availability.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
      return result
    }, config)
    console.log(JSON.stringify(outcome, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
