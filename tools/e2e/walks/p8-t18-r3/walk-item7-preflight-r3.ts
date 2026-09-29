import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const PEOPLE = [
  { jobNumber: '80000', personId: '6cd5239bd9c67d5f5b07322deb', label: 'ماهر عوض الرياحي' },
  { jobNumber: '80010', personId: 'f3b94c85284f5ca5ca98bc7ea3', label: 'حسن كامل المومني' },
]
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
  TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3002', TAJWAL_E2E_APP_PORT: '5175',
  TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })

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
    await loginAs(context, 'U-104', config)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const batchState = await step(page, { name: 'P8-T18 r3 item 7 isolated batch and seeded-person preflight', actor: 'U-104 payroll accountant', screen: 'E-9',
      action: 'Read current opening batches and the E-6 accounts for fixture jobs 80000 and 80010 on tajwal_qa_p8gate before entering plans.',
      expected: 'No prior batch blocks the gate; the 1000/3 person has no pre-existing advance or suspense on this isolated database.' }, async () => {
      await gotoScreen(page, 'E-9', {}, { config })
      const batches = await api(page, '/api/opening-balances/batches')
      const rows = (batches.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
      const accounts = []
      for (const person of PEOPLE) {
        const financial = await api(page, `/api/persons/${person.personId}/financial-account`)
        await gotoScreen(page, 'E-6', { person: person.personId }, { config })
        const text = await page.locator('body').innerText()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', `item-7-e6-before-${person.jobNumber}-r3.png`), fullPage: true })
        accounts.push({ ...person, financialStatus: financial.status, financialAccount: financial.body, screenText: text })
      }
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-batches-before-r3.png'), fullPage: true })
      return { batchStatus: batches.status, batches: rows, accounts }
    }, config)
    await writeFile(join(RUN_DIR, 'evidence', 'item-7-preflight-r3.json'), JSON.stringify(batchState, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(batchState, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.stack ?? error.message : String(error)); process.exitCode = 1 })
