import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const NAME = 'تقرير رواتب الجولة الثانية دون مرشح'

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    await loginAs(context, 'U-104', config)
    const evidence = await step(page, {
      name: 'P8-T18 r3 item 2 export from history row', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Click the August item-2 report history row and inspect the available export controls.',
      expected: 'The selected history run exposes its PDF export from that row.',
    }, async () => {
      await gotoScreen(page, 'RP-2', {}, { config })
      const history = page.getByTestId('rp2-history')
      const matches = history.locator('tbody tr').filter({ hasText: NAME })
      const before = await matches.allInnerTexts()
      if (!before.length) throw new Error('The August report history row is not present.')
      await matches.first().click()
      await page.waitForTimeout(300)
      const exportCount = await page.getByTestId('rp2-export-pdf').count()
      const errorCount = await page.getByTestId('rp2-export-error-pdf').count()
      const body = await page.locator('body').innerText()
      const after = await matches.allInnerTexts()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-2-history-row-pdf.png'), fullPage: true })
      const evidence = { historyRows: before, historyRowsAfterClick: after, currentUrl: page.url(), pdfExportControlCount: exportCount,
        pdfErrorControlCount: errorCount, body, finding: exportCount === 0 ? 'History row has no PDF export action; RP-2 requires a selected live run to show the PDF link.' : null }
      await writeFile(join(RUN_DIR, 'evidence', 'item-2-history-row-pdf.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 })
      return evidence
    }, config)
    console.log(JSON.stringify(evidence, null, 2))
  } finally { await closeContext(context); await browser.close() }
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error)); process.exitCode = 1 })
