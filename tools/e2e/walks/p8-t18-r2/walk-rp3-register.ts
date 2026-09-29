import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR })
const BATCH_ID = '01M3NZ261GGNXZCEGQPJ21RKRC'

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  const outcomes: Record<string, unknown> = {}
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', config)
    outcomes.rp3Unexplained = await step(page, {
      name: 'P8-T18 item 5 RP-3 unexplained migrated override chase list', actor: 'U-104 payroll accountant', screen: 'RP-3',
      action: 'Filter the exceptions ledger to the unexplained rows and inspect the server count and chase rows.',
      expected: 'Six MIG-UNEXPLAINED rows from the 40-row migration register are listed and each opens its subject.',
    }, async () => {
      await gotoScreen(page, 'RP-3', {}, { config })
      await page.getByTestId('rp3-filter-reason').selectOption('NONE')
      await page.getByTestId('rp3-chase-count').waitFor({ state: 'visible' })
      await page.waitForTimeout(500)
      const response = await page.evaluate(async () => {
        const r = await fetch('/api/reports/exceptions-ledger?unexplained=true', { credentials: 'include' })
        return { status: r.status, body: await r.json().catch(() => null) }
      })
      const body = response.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number; kpis?: Record<string, unknown> }
      const chaseRows = await page.getByTestId('rp3-chase-row').allInnerTexts()
      const ledgerRows = await page.getByTestId('rp3-ledger-row').allInnerTexts()
      const text = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-rp3-unexplained-register.png'), fullPage: true })
      await writeFile(join(RUN_DIR, 'evidence', 'item-5-rp3-unexplained-register.txt'), `${text}\n\nChase rows:\n${chaseRows.join('\n')}\n\nLedger rows:\n${ledgerRows.join('\n')}`, { mode: 0o600 })
      return { response, chaseRowCount: chaseRows.length, chaseRows, ledgerRowCount: ledgerRows.length, ledgerRows, uiCount: await page.getByTestId('rp3-chase-count').innerText(), serverKpis: body.kpis, totalRowCount: body.total_row_count, screenText: text }
    }, config)

    outcomes.migratedOverridePanel = await step(page, {
      name: 'P8-T18 item 5 W3-9 migrated override panel', actor: 'U-104 payroll accountant', screen: 'E-9',
      action: 'Read the migrated-override panel at its ruled migrated=true route without editing owner data.',
      expected: 'The panel shows the 40-row register with six MIG-UNEXPLAINED entries and migration_id provenance.',
    }, async () => {
      await gotoScreen(page, 'E-9', { batch: BATCH_ID, panel: 'migrated-overrides' }, { config })
      const response = await page.evaluate(async () => {
        const r = await fetch('/api/overrides?migrated=true&limit=200', { credentials: 'include' })
        return { status: r.status, body: await r.json().catch(() => null) }
      })
      const rows = await page.getByTestId('e9-override-row').allInnerTexts()
      const text = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-e9-migrated-overrides-panel.png'), fullPage: true })
      await writeFile(join(RUN_DIR, 'evidence', 'item-5-e9-migrated-overrides-panel.txt'), `${text}\n\nOverride rows:\n${rows.join('\n')}`, { mode: 0o600 })
      return { response, uiRowCount: rows.length, rows, screenText: text }
    }, config)

    await writeFile(join(RUN_DIR, 'evidence', 'walk-rp3-register.json'), JSON.stringify(outcomes, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(outcomes, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
