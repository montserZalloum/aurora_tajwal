import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const TEMPLATE_NAME = 'تقرير رواتب الجولة الثانية دون مرشح'
const PERIOD = '2026-08'

function config() {
  return loadConfig({
    HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function readApi(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  await mkdir(join(RUN_DIR, 'exports'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const context = await createContext(browser, { config: cfg, userId: 'U-104' })
  const result: Record<string, unknown> = {}
  try {
    const page = await context.newPage()
    await loginAs(context, 'U-104', cfg)
    let runId = ''
    try {
      result.run = await step(page, {
        name: 'P8-T18 item 2 RP-2 run August and compare pages', actor: 'U-104 payroll accountant', screen: 'RP-2',
        action: 'Run the unfiltered published payroll template for August 2026; compare the visible first page and server page 3 totals.',
        expected: 'Rows are non-zero, the SSE run completes, and total row count and server totals match across page requests.',
      }, async () => {
        await gotoScreen(page, 'RP-2', {}, { config: cfg })
        const templates = await readApi(page, '/api/report-templates?status=published')
        const rows = (templates.body as { rows?: Array<{ id: string; name_ar: string }> }).rows ?? []
        const template = rows.find((entry) => entry.name_ar === TEMPLATE_NAME)
        if (!template) throw new Error('Published unfiltered August template is missing from the RP-2 catalog.')
        await page.getByTestId(`rp2-catalog-${template.id}`).click()
        await page.getByTestId('rp2-period').fill(PERIOD)
        const createRun = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
        await page.getByTestId('rp2-run').click()
        const created = await createRun
        if (!created.ok()) throw new Error(`report run returned ${created.status()}`)
        const createdBody = await created.json() as { run_id?: string }
        runId = createdBody.run_id ?? ''
        if (!runId) throw new Error('The report run response did not include run_id.')
        await page.getByTestId('rp2-row-count').waitFor({ state: 'visible', timeout: 60_000 })
        const runRead = await readApi(page, `/api/report-runs/${runId}`)
        const page1 = await readApi(page, `/api/report-runs/${runId}/rows?page=1&size=1`)
        const page3 = await readApi(page, `/api/report-runs/${runId}/rows?page=3&size=1`)
        const uiRowCount = await page.getByTestId('rp2-row-count').innerText()
        const canNext = await page.getByTestId('rp2-next').isEnabled()
        const tableText = await page.getByTestId('rp2-rows').innerText()
        const screenText = await page.locator('body').innerText()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-2-rp2-august-results.png'), fullPage: true })
        await writeFile(join(RUN_DIR, 'evidence', 'item-2-rp2-august-results.txt'), `${screenText}\n\nUI row count: ${uiRowCount}\nPage 1: ${JSON.stringify(page1)}\nPage 3: ${JSON.stringify(page3)}\n`, { mode: 0o600 })
        result.runId = runId
        result.page1 = page1
        result.page3 = page3
        result.uiRowCount = uiRowCount
        result.tableText = tableText
        result.screenText = screenText
        return { templateId: template.id, period: PERIOD, run: runRead, uiRowCount, canNext, tableText, page1, page3, screenText }
      }, cfg)
    } catch (error) {
      result.runError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      if (!runId) {
        const recent = await readApi(page, '/api/report-runs?size=20').catch(() => ({ status: 0, body: null }))
        const recentRows = (recent.body as { rows?: Array<{ id: string; template_id: string; period?: string }> } | null)?.rows ?? []
        runId = recentRows[0]?.id ?? ''
      }
    }

    if (runId) {
      const requireFromApi = createRequire(join(ROOT, 'api/package.json'))
      const ExcelJS = requireFromApi('exceljs') as { Workbook: new () => { xlsx: { readFile(path: string): Promise<void> }; worksheets: Array<{ name: string; views?: Array<{ rightToLeft?: boolean }>; rowCount: number; actualColumnCount: number; getRow(n: number): { values: unknown[]; getCell(n: number): { value: unknown; type: number; numFmt: string } } }> } }
      const xlsxPath = join(RUN_DIR, 'exports', 'p8-t18-rp2-r3-2026-08.xlsx')
      try {
        result.excel = await step(page, {
          name: 'P8-T18 item 2 RP-2 Excel workbook inspection', actor: 'U-104 payroll accountant', screen: 'RP-2',
          action: 'Download the August workbook and inspect RTL, numeric cells, totals row, and metadata with ExcelJS.',
          expected: 'The workbook is right-to-left, money cells remain numbers, totals include row count, and sheet معلومات contains run metadata.',
        }, async () => {
          const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-xlsx').click()])
          await download.saveAs(xlsxPath)
          const workbook = new ExcelJS.Workbook()
          await workbook.xlsx.readFile(xlsxPath)
          const sheets = workbook.worksheets.map((sheet) => ({
            name: sheet.name,
            rightToLeft: sheet.views?.[0]?.rightToLeft ?? false,
            rowCount: sheet.rowCount,
            columnCount: sheet.actualColumnCount,
            header: sheet.getRow(1).values,
            totalsRow: sheet.getRow(sheet.rowCount).values,
            cells: Array.from({ length: sheet.actualColumnCount }, (_, i) => {
              const cell = sheet.getRow(Math.min(2, sheet.rowCount)).getCell(i + 1)
              return { column: i + 1, value: cell.value, type: cell.type, numFmt: cell.numFmt }
            }),
          }))
          const summary = { path: xlsxPath, sheets, infoSheet: sheets.find((sheet) => sheet.name === 'معلومات') ?? null }
          await writeFile(join(RUN_DIR, 'evidence', 'item-2-exceljs-2026-08.json'), JSON.stringify(summary, null, 2), { mode: 0o600 })
          return summary
        }, cfg)
      } catch (error) {
        result.excelError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      }

      try {
        result.pdf = await step(page, {
          name: 'P8-T18 item 2 RP-2 PDF export inspection', actor: 'U-104 payroll accountant', screen: 'RP-2',
          action: 'Export the August report as PDF and inspect embedded fonts and logical text order.',
          expected: 'The PDF embeds only IBM Plex Sans Arabic and JetBrains Mono; pdftotext -layout preserves logical order and negatives render as negatives.',
        }, async () => {
          const errorButton = page.getByTestId('rp2-export-error-pdf')
          const exportButton = page.getByTestId('rp2-export-pdf')
          const errorCount = await errorButton.count()
          const exportCount = await exportButton.count()
          const body = await page.locator('body').innerText()
          if (errorCount && exportCount === 0) {
            const note = { pdfButtonCount: exportCount, errorButtonCount: errorCount, errorText: await errorButton.innerText(), body }
            await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdf-export-unavailable-r3.json'), JSON.stringify(note, null, 2), { mode: 0o600 })
            return note
          }
          const pdfPath = join(RUN_DIR, 'exports', 'p8-t18-rp2-r3-2026-08.pdf')
          const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()])
          await download.saveAs(pdfPath)
          const { execFileSync } = await import('node:child_process')
          const fonts = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' })
          const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' })
          await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdffonts-r3.txt'), fonts, { mode: 0o600 })
          await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdftotext-layout-r3.txt'), text, { mode: 0o600 })
          return { path: pdfPath, fonts, text }
        }, cfg)
      } catch (error) {
        result.pdfError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      }
    }

    await writeFile(join(RUN_DIR, 'evidence', 'walk-item2-r3.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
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
