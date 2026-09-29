import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../')
const requireFromApi = createRequire(join(ROOT, 'api/package.json'))
const ExcelJS = requireFromApi('exceljs') as { Workbook: new () => any }
const BATCH_ID = '01M3NZ261GGNXZCEGQPJ21RKRC'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR })

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', config)
    const result = await step(page, {
      name: 'P8-T18 item 7 E-9 reconciliation report downloads', actor: 'U-104 payroll accountant', screen: 'E-9',
      action: 'Export the posted E-9 reconciliation report and download the available workbook from the rendered UI.',
      expected: 'The workbook download is available; PDF availability is recorded separately.',
    }, async () => {
      await gotoScreen(page, 'E-9', { batch: BATCH_ID }, { config })
      const enqueuePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
      await page.getByTestId('e9-export-report').click()
      const enqueueResponse = await enqueuePromise
      const queued = await enqueueResponse.json() as { run_id?: string }
      if (!enqueueResponse.ok() || !queued.run_id) throw new Error(`E-9 report enqueue returned ${enqueueResponse.status()}`)
      let run: Record<string, unknown> = {}
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const response = await page.evaluate(async (id) => {
          const r = await fetch(`/api/report-runs/${id}`, { credentials: 'include' })
          return { status: r.status, body: await r.json() }
        }, queued.run_id)
        run = response.body as Record<string, unknown>
        if (run.status === 'succeeded' || run.status === 'failed') break
        await page.waitForTimeout(500)
      }
      const xlsxLink = page.getByTestId('e9-export-xlsx')
      await xlsxLink.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => undefined)
      let xlsxPath: string | null = null
      let linkCount = await xlsxLink.count()
      if (linkCount > 0) {
        const downloadPromise = page.waitForEvent('download', { timeout: 10_000 })
        await xlsxLink.click()
        const download = await downloadPromise
        xlsxPath = join(RUN_DIR, 'exports', 'p8-t18-e9-reconciliation.xlsx')
        await mkdir(dirname(xlsxPath), { recursive: true })
        await download.saveAs(xlsxPath)
      }
      const pdfCount = await page.getByTestId('e9-export-pdf').count()
      const workbookEvidence: Record<string, unknown> = { path: xlsxPath, exists: !!xlsxPath }
      if (xlsxPath) {
        const workbook = new ExcelJS.Workbook()
        await workbook.xlsx.readFile(xlsxPath)
        workbookEvidence.sheets = workbook.worksheets.map((sheet) => ({ name: sheet.name, rightToLeft: sheet.views.some((view: { rightToLeft?: boolean }) => view.rightToLeft === true), rowCount: sheet.rowCount, firstRows: sheet.getSheetValues().slice(1, 4) }))
      }
      const visibleText = await page.locator('body').innerText()
      const evidence = { runId: queued.run_id, run, xlsxLinkCountAfterWait: linkCount, pdfLinkCountAfterWait: pdfCount, workbook: workbookEvidence, visibleText }
      await writeFile(join(RUN_DIR, 'evidence', 'item-7-e9-export-downloads.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 })
      return evidence
    }, config)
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
