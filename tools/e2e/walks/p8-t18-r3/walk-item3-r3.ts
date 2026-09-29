import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const TEMPLATE_NAME = 'تقرير رواتب الجولة الثانية دون مرشح'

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
  const result: Record<string, unknown> = {}
  try {
    const user = {
      id: process.env.P8_SITE_PAYROLL_ID ?? '',
      login: 'p8.site-payroll',
      display_name: 'محاسب رواتب موقع المرحلة الثامنة',
    }
    if (!user.id) throw new Error('Read-only psql did not supply P8_SITE_PAYROLL_ID.')
    result.actor = { login: user.login, display_name: user.display_name }

    const context = await createContext(browser, { config: cfg, userId: 'P8-SITE-PAYROLL' })
    try {
      const page = await context.newPage()
      // The shared loginAs helper uses userId as the login name; this seed account has
      // a deterministic ULID account id and the distinct login p8.site-payroll.
      await page.goto(`${cfg.appUrl}/login`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('login-realm').selectOption('staff')
      await page.getByTestId('login-username').fill(user.login)
      const password = process.env.SEED_DEFAULT_PASSWORD
      if (!password) throw new Error('SEED_DEFAULT_PASSWORD is not available to the browser stage.')
      await page.getByTestId('login-password').fill(password)
      await page.getByTestId('login-submit').click()
      await page.locator('aside nav').waitFor({ state: 'visible', timeout: cfg.timeoutMs })
      result.walk = await step(page, {
        name: 'P8-T18 item 3 RP-2 site-scoped payroll accountant', actor: 'p8.site-payroll site-scoped payroll accountant', screen: 'RP-2',
        action: 'Run the same published, unfiltered August payroll template as p8.site-payroll and compare rows and totals with the unscoped site aggregates.',
        expected: 'Only the account’s permitted site is returned; its values match that site’s unscoped totals.',
      }, async () => {
        await gotoScreen(page, 'RP-2', {}, { config: cfg })
        const templates = await readApi(page, '/api/report-templates?status=published')
        const templateRows = (templates.body as { rows?: Array<{ id: string; name_ar: string }> }).rows ?? []
        const template = templateRows.find((entry) => entry.name_ar === TEMPLATE_NAME)
        if (!template) throw new Error('The published August template is not visible to p8.site-payroll.')
        await page.getByTestId(`rp2-catalog-${template.id}`).click()
        await page.getByTestId('rp2-period').fill('2026-08')
        const runResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
        await page.getByTestId('rp2-run').click()
        const runResponse = await runResponsePromise
        if (!runResponse.ok()) throw new Error(`site-scoped report run returned ${runResponse.status()}`)
        const created = await runResponse.json() as { run_id?: string }
        if (!created.run_id) throw new Error('Site-scoped report response has no run_id.')
        await page.getByTestId('rp2-row-count').waitFor({ state: 'visible', timeout: 60_000 })
        const run = await readApi(page, `/api/report-runs/${created.run_id}`)
        const rows = await readApi(page, `/api/report-runs/${created.run_id}/rows?page=1&size=50`)
        const resultRows = (rows.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number; totals?: Record<string, { value: string; row_count: number }> }).rows ?? []
        const totals = (rows.body as { totals?: Record<string, { value: string; row_count: number }> }).totals ?? {}
        const uiCount = await page.getByTestId('rp2-row-count').innerText()
        const resultText = await page.getByTestId('rp2-rows').innerText()
        const screenText = await page.locator('body').innerText()
        const unscoped = [
          { site: 'التضامن', net: '3081.7967', gross: '3328.5230', deductions: '246.7263', ss_employee: '246.7263', ss_employer: '468.7801' },
          { site: 'سمنترا', net: '-22535.9100', gross: '3359.8826', deductions: '25895.7926', ss_employee: '145.7926', ss_employer: '277.0060' },
        ]
        const site = String(resultRows[0]?.site ?? '')
        const unscopedSite = unscoped.find((entry) => entry.site === site)
        const siteTotalsMatch = !!unscopedSite && Object.entries(unscopedSite).filter(([key]) => key !== 'site').every(([key, value]) => totals[key]?.value === value)
        const xlsxPath = join(RUN_DIR, 'exports', 'item-3-site-payroll.xlsx')
        const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-xlsx').click()])
        await download.saveAs(xlsxPath)
        const requireFromApi = createRequire(join(ROOT, 'api/package.json'))
        const ExcelJS = requireFromApi('exceljs') as { Workbook: new () => { xlsx: { readFile(path: string): Promise<void> }; worksheets: Array<{ name: string; rowCount: number; getRow(n: number): { values: unknown[] } }> } }
        const workbook = new ExcelJS.Workbook()
        await workbook.xlsx.readFile(xlsxPath)
        const sheet = workbook.worksheets[0]
        const xlsxRows = Array.from({ length: Math.max(0, sheet.rowCount - 2) }, (_, index) => sheet.getRow(index + 2).values)
        const xlsxSiteCells = xlsxRows.map((row) => String(row[1] ?? '')).filter(Boolean)
        const xlsxOnlyScopedSite = xlsxSiteCells.every((value) => value === site)
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-3-rp2-site-payroll.png'), fullPage: true })
        await writeFile(join(RUN_DIR, 'evidence', 'item-3-rp2-site-payroll.json'), JSON.stringify({ actor: result.actor, templateId: template.id, runId: created.run_id, run, rows: rows.body, site, siteTotalsMatch, uiCount, resultText, screenText, xlsxPath, xlsxSheet: sheet.name, xlsxRows, xlsxSiteCells, xlsxOnlyScopedSite }, null, 2), { mode: 0o600 })
        result.site = site
        result.rows = resultRows
        result.totals = totals
        result.totalRowCount = (rows.body as { total_row_count?: number }).total_row_count
        result.uiCount = uiCount
        result.siteTotalsMatch = siteTotalsMatch
        result.xlsxPath = xlsxPath
        result.xlsxSiteCells = xlsxSiteCells
        result.xlsxOnlyScopedSite = xlsxOnlyScopedSite
        result.resultText = resultText
        result.screenText = screenText
        return { site, rows: resultRows, totals, totalRowCount: result.totalRowCount, uiCount, siteTotalsMatch, resultText, screenText, xlsxPath, xlsxSiteCells, xlsxOnlyScopedSite }
      }, cfg)
    } finally { await closeContext(context) }
    await writeFile(join(RUN_DIR, 'evidence', 'walk-item3-r3.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(result, null, 2))
  } finally { await browser.close() }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
