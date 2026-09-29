import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const WORKTREE = resolve(import.meta.dirname, '../../../..')
const TEMPLATE_NAME = 'تقرير رواتب T18 — نسخة 3'
const PERIOD = '2026-08'

function browserConfig() {
  return loadConfig({
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    TAJWAL_E2E_WORKTREE: WORKTREE,
    TAJWAL_E2E_API_PORT: '3001',
    TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk',
    TAJWAL_E2E_RUN_DIR: RUN_DIR,
    TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function main(): Promise<void> {
  await mkdir(join(RUN_DIR, 'exports'), { recursive: true, mode: 0o700 })
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const config = browserConfig()
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  const pollStatuses: string[] = []
  try {
    const page = await context.newPage()
    const run = await step(page, {
      name: 'P8-T18 item 2 RP-2 seeded August period',
      actor: 'U-104 payroll accountant',
      screen: 'RP-2',
      action: 'Run the same published template for the seeded 2026-08 payroll period.',
      expected: 'The report contains the seeded August payroll rows and stable server totals.',
    }, async () => {
      await loginAs(context, 'U-104', config)
      await gotoScreen(page, 'RP-2', {}, { config })
      const published = await page.evaluate(async (expectedName) => {
        const response = await fetch('/api/report-templates?status=published', { credentials: 'include' })
        if (!response.ok) throw new Error(`published template read returned ${response.status}`)
        const payload = await response.json() as { rows?: Array<{ id: string; name_ar: string }> }
        return payload.rows?.find((row) => row.name_ar === expectedName) ?? null
      }, TEMPLATE_NAME)
      if (!published) throw new Error('Published RP-1 template was not visible in the creator catalog.')
      await page.getByTestId(`rp2-catalog-${published.id}`).click()
      page.on('response', async (response) => {
        if (response.request().method() !== 'GET' || !/\/report-runs\/[0-9A-HJKMNP-TV-Z]{26}$/.test(response.url())) return
        try {
          const payload = await response.json() as { status?: string }
          if (payload.status) pollStatuses.push(payload.status)
        } catch { /* A non-JSON response is not a run status sample. */ }
      })
      const runResponse = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
      await page.getByTestId('rp2-period').fill(PERIOD)
      await page.getByTestId('rp2-run').click()
      const posted = await runResponse
      if (!posted.ok()) throw new Error(`report run returned ${posted.status()}`)
      await page.getByTestId('rp2-row-count').waitFor({ state: 'visible', timeout: 60_000 })
      const payload = await posted.json() as { id?: string }
      return {
        templateId: published.id,
        runId: payload.id,
        period: PERIOD,
        rowCount: await page.getByTestId('rp2-row-count').innerText(),
        rows: await page.getByTestId('rp2-rows').innerText(),
        visibleText: await page.locator('body').innerText(),
      }
    }, config)

    const xlsxPath = join(RUN_DIR, 'exports', 'p8-t18-rp2-2026-08.xlsx')
    const excel = await step(page, {
      name: 'P8-T18 item 2 RP-2 August workbook inspection',
      actor: 'U-104 payroll accountant',
      screen: 'RP-2',
      action: 'Download the August workbook and inspect its sheets and numeric cells with ExcelJS.',
      expected: 'The workbook is RTL, amount cells are numbers, the totals row has row count, and معلومات contains run metadata.',
    }, async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-xlsx').click()])
      await download.saveAs(xlsxPath)
      const requireFromApi = createRequire(resolve(WORKTREE, 'api/package.json'))
      const ExcelJS = requireFromApi('exceljs') as {
        Workbook: new () => {
          xlsx: { readFile(path: string): Promise<void> }
          worksheets: Array<{
            name: string
            views?: Array<{ rightToLeft?: boolean }>
            rowCount: number
            actualColumnCount: number
            getRow(n: number): { values: unknown[]; getCell(i: number): { value: unknown; type: number; numFmt: string } }
          }>
        }
      }
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(xlsxPath)
      const sheets = workbook.worksheets.map((sheet) => {
        const totalsRow = sheet.getRow(sheet.rowCount)
        return {
          name: sheet.name,
          rightToLeft: sheet.views?.[0]?.rightToLeft ?? false,
          rowCount: sheet.rowCount,
          columns: sheet.actualColumnCount,
          header: sheet.getRow(1).values,
          totalsRow: totalsRow.values,
          numericCells: Array.from({ length: sheet.actualColumnCount }, (_, index) => {
            const cell = totalsRow.getCell(index + 1)
            return typeof cell.value === 'number'
              ? { column: index + 1, value: cell.value, type: cell.type, numFmt: cell.numFmt }
              : null
          }).filter(Boolean),
        }
      })
      const summary = { path: xlsxPath, pollStatuses, run, sheets, infoSheet: sheets.find((sheet) => sheet.name === 'معلومات')?.name }
      await writeFile(join(RUN_DIR, 'evidence', 'item-2-exceljs-2026-08.json'), JSON.stringify(summary, null, 2), { mode: 0o600 })
      return summary
    }, config)

    console.log(JSON.stringify({ pollStatuses, run, excel }, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
