import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const TEMPLATE_NAME = 'تقرير رواتب T18 — نسخة 3'

function browserConfig() {
  return loadConfig({
    HOME: process.env.HOME, PATH: process.env.PATH,
    TAJWAL_E2E_WORKTREE: process.cwd(), TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000',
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
    await step(page, {
      name: 'P8-T18 item 2 RP-2 select and run', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Select the published RP-1 template and run period 2026-09.',
      expected: 'The runner polls the run until succeeded and displays stable server rows and totals.',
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
      const runResponses = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
      page.on('response', async (response) => {
        if (response.request().method() === 'GET' && /\/report-runs\/[0-9A-HJKMNP-TV-Z]{26}$/.test(response.url())) {
          try {
            const payload = await response.json() as { status?: string }
            if (payload.status) pollStatuses.push(payload.status)
          } catch { /* A non-JSON response is not a run status sample. */ }
        }
      })
      await page.getByTestId('rp2-period').fill('2026-09')
      await page.getByTestId('rp2-run').click()
      await runResponses
      await page.getByTestId('rp2-row-count').waitFor({ state: 'visible', timeout: 60_000 })
      return {
        report: published.name_ar,
        period: '2026-09',
        rowCount: await page.getByTestId('rp2-row-count').innerText(),
        rows: await page.getByTestId('rp2-rows').innerText(),
      }
    }, config)

    const xlsxPath = join(RUN_DIR, 'exports', 'p8-t18-rp2.xlsx')
    await step(page, {
      name: 'P8-T18 item 2 RP-2 workbook download', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Download the workbook from the report-run export link.', expected: 'The Excel export downloads from the server.',
    }, async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-xlsx').click()])
      await download.saveAs(xlsxPath)
      return { path: xlsxPath }
    }, config)

    const requireFromApi = createRequire(resolve(process.cwd(), 'package.json'))
    const ExcelJS = requireFromApi('exceljs') as { Workbook: new () => { xlsx: { readFile(path: string): Promise<void> }; worksheets: Array<{ name: string; views?: Array<{ rightToLeft?: boolean }>; rowCount: number; actualColumnCount: number; getRow(n: number): { values: unknown[]; getCell(i: number): { value: unknown; type: number; numFmt: string } } }> } }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(xlsxPath)
    const workbookSummary = workbook.worksheets.map((sheet) => {
      const totalsRow = sheet.getRow(sheet.rowCount)
      return {
        name: sheet.name,
        rightToLeft: sheet.views?.[0]?.rightToLeft ?? false,
        rowCount: sheet.rowCount,
        columns: sheet.actualColumnCount,
        header: sheet.getRow(1).values,
        totalsRow: totalsRow.values,
        numericCells: Array.from({ length: sheet.actualColumnCount }, (_, i) => {
          const cell = totalsRow.getCell(i + 1)
          return typeof cell.value === 'number' ? { column: i + 1, value: cell.value, type: cell.type, numFmt: cell.numFmt } : null
        }).filter(Boolean),
      }
    })
    const infoSheet = workbookSummary.find((sheet) => sheet.name === 'معلومات')
    await writeFile(join(RUN_DIR, 'evidence', 'item-2-exceljs.json'), JSON.stringify({ pollStatuses, sheets: workbookSummary }, null, 2), { mode: 0o600 })

    const pdfPath = join(RUN_DIR, 'exports', 'p8-t18-rp2.pdf')
    await step(page, {
      name: 'P8-T18 item 2 RP-2 PDF download', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Download the PDF from the report-run export link.', expected: 'The PDF export downloads from the server.',
    }, async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-pdf').click()])
      await download.saveAs(pdfPath)
      return { path: pdfPath }
    }, config)

    const fonts = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' })
    const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' })
    await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdffonts.txt'), fonts, { mode: 0o600 })
    await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdftotext-layout.txt'), text, { mode: 0o600 })
    await writeFile(join(RUN_DIR, 'evidence', 'item-2-export-summary.json'), JSON.stringify({ pollStatuses, sheets: workbookSummary, infoSheet: infoSheet?.name, fonts, text }, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ pollStatuses, sheets: workbookSummary, infoSheet: infoSheet?.name, fonts, text }, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
