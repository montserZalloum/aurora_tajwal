import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
}

async function readApi(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const context = await createContext(browser, { config: cfg, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', cfg)
    const result = await step(page, {
      name: 'P8-T18 item 5 RP-3 migrated unexplained chase list', actor: 'U-104 payroll accountant', screen: 'RP-3',
      action: 'Filter RP-3 to unexplained migrated overrides, inspect all chase rows and open one row’s E-9 subject panel.',
      expected: 'The server and screen show five remaining migrated unexplained rows; opening a row reaches the E-9 migrated-overrides panel, RP-3 exposes no edit controls, and reason labels do not expose keys.',
    }, async () => {
      const api = await readApi(page, '/api/reports/exceptions-ledger?unexplained=true')
      const allLedgerApi = await readApi(page, '/api/reports/exceptions-ledger')
      const migrationApi = await readApi(page, '/api/overrides?migrated=true&limit=50&page=1')
      await writeFile(join(RUN_DIR, 'evidence', 'item-5-migrated-overrides-read-r3.json'), JSON.stringify(migrationApi, null, 2), { mode: 0o600 })
      await gotoScreen(page, 'RP-3', {}, { config: cfg })
      const reasonFilter = page.getByTestId('rp3-filter-reason')
      const reasonOptions = await reasonFilter.locator('option').allTextContents()
      const reasonOptionValues = await reasonFilter.locator('option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
      await reasonFilter.selectOption('NONE')
      await page.getByTestId('rp3-chase-count').waitFor({ state: 'visible' })
      await page.waitForTimeout(700)
      const chaseLoc = page.getByTestId('rp3-chase-row')
      const chaseRows = await chaseLoc.allInnerTexts()
      const allLedgerRows = await page.getByTestId('rp3-ledger-row').allInnerTexts()
      const countText = await page.getByTestId('rp3-chase-count').innerText()
      const screenText = await page.locator('body').innerText()
      const editControls = await page.locator('input,textarea,select,[contenteditable="true"]').count()
      const editButtons = await page.locator('button').allInnerTexts()
      const ledgerEditControls = await page.getByTestId('rp3-ledger-row').locator('input,textarea,select,button,[contenteditable="true"]').count()
      const ledgerChaseLinks = await page.getByTestId('rp3-chase-row').getByRole('link').count()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-rp3-before-second-void.png'), fullPage: true })
      await writeFile(join(RUN_DIR, 'evidence', 'item-5-rp3-before-second-void.txt'), `${screenText}\n\nChase rows:\n${chaseRows.join('\n')}\n\nLedger rows:\n${allLedgerRows.join('\n')}\n\nEdit controls: ${editControls}\nButtons: ${editButtons.join(' | ')}`, { mode: 0o600 })

      let opened: Record<string, unknown> = { attempted: false }
      if (chaseRows.length > 0) {
        const firstRow = chaseLoc.first()
        const link = firstRow.getByRole('link')
        opened = {
          attempted: true,
          rowText: await firstRow.innerText(),
          linkText: await link.innerText(),
        }
        await link.click()
        await page.waitForURL(/employee\/opening-balances\?panel=migrated-overrides/)
        await page.locator('section[data-testid="e9-migrated-overrides"]').waitFor({ state: 'visible' })
        const openedText = await page.locator('body').innerText()
        const migratedRows = await page.getByTestId('e9-override-row').allInnerTexts()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-rp3-row-opened-e9-panel-r3.png'), fullPage: true })
        await writeFile(join(RUN_DIR, 'evidence', 'item-5-rp3-row-opened-e9-panel-r3.txt'), `${openedText}\n\nVisible migrated override rows:\n${migratedRows.join('\n')}`, { mode: 0o600 })
        opened = { ...opened, url: page.url(), openedText, migratedPanelRows: migratedRows }
      }
      const body = api.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number; kpis?: Record<string, unknown> }
      const allBody = allLedgerApi.body as { total_row_count?: number; kpis?: Record<string, unknown> }
      const migrationBody = migrationApi.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number }
      return {
        api: { status: api.status, total_row_count: body.total_row_count, kpis: body.kpis,
          rows: (body.rows ?? []).map((row) => ({ id: row.id, migration_id: row.migration_id, status: row.status, reason_code: row.reason_code, source_ref: row.source_ref, subject_ref: row.subject_ref })) },
        allLedger: { status: allLedgerApi.status, total_row_count: allBody.total_row_count, kpis: allBody.kpis },
        migrationApi: { status: migrationApi.status, total_row_count: migrationBody.total_row_count, page_row_count: migrationBody.rows?.length,
          statuses: (migrationBody.rows ?? []).reduce<Record<string, number>>((acc, row) => { const key = String(row.status); acc[key] = (acc[key] ?? 0) + 1; return acc }, {}),
          migrationIds: [...new Set((migrationBody.rows ?? []).map((row) => row.migration_id))] },
        uiChaseCount: countText,
        chaseRowCount: chaseRows.length,
        chaseRows,
        ledgerRowCount: allLedgerRows.length,
        ledgerRows: allLedgerRows,
        editControls,
        ledgerEditControls,
        ledgerChaseLinks,
        reasonOptions,
        reasonOptionValues,
        reasonOptionsContainCodeKeys: reasonOptions.some((label) => /MIG-[A-Z0-9_-]+|\brpt_[A-Za-z0-9_]+/.test(label)),
        editButtons,
        screenText,
        opened,
      }
    }, cfg)
    await writeFile(join(RUN_DIR, 'evidence', 'item-5-rp3-before-second-void.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
